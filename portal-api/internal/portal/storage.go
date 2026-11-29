package portal

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"image"
	"io"
	"path"
	"regexp"
	"strings"
	"time"

	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type BlobStore interface {
	Health(ctx context.Context) error
	Put(ctx context.Context, key string, body io.Reader, contentType string) error
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
}

// Health verifies the exact permissions the portal needs for a later upload:
// an object can be written and removed again. It is intentionally stronger
// than a bucket listing check, which may be unavailable for least-privilege
// S3 credentials even though uploads work correctly.
func (storage *S3BlobStore) Health(ctx context.Context) error {
	key := fmt.Sprintf("health-probes/%d", time.Now().UnixNano())
	if err := storage.Put(ctx, key, strings.NewReader("ready"), "text/plain"); err != nil {
		return fmt.Errorf("write object-storage health probe: %w", err)
	}
	if err := storage.Delete(ctx, key); err != nil {
		return fmt.Errorf("delete object-storage health probe: %w", err)
	}
	return nil
}

type S3BlobStore struct {
	client               *s3.Client
	bucket               string
	serverSideEncryption string
}

func NewS3BlobStore(ctx context.Context, config Config) (*S3BlobStore, error) {
	loadOptions := []func(*awsconfig.LoadOptions) error{
		awsconfig.WithRegion(config.S3Region),
		awsconfig.WithCredentialsProvider(credentials.NewStaticCredentialsProvider(config.S3AccessKeyID, config.S3SecretAccessKey, "")),
	}
	if config.S3Endpoint != "" {
		loadOptions = append(loadOptions, awsconfig.WithBaseEndpoint(config.S3Endpoint))
	}
	awsConfig, err := awsconfig.LoadDefaultConfig(ctx, loadOptions...)
	if err != nil {
		return nil, fmt.Errorf("configure object storage: %w", err)
	}
	return &S3BlobStore{
		client:               s3.NewFromConfig(awsConfig, func(options *s3.Options) { options.UsePathStyle = config.S3ForcePathStyle }),
		bucket:               config.S3Bucket,
		serverSideEncryption: config.S3ServerSideEncryption,
	}, nil
}

func (storage *S3BlobStore) Put(ctx context.Context, key string, body io.Reader, contentType string) error {
	input := &s3.PutObjectInput{
		Bucket:      aws.String(storage.bucket),
		Key:         aws.String(key),
		Body:        body,
		ContentType: aws.String(contentType),
	}
	if storage.serverSideEncryption == "AES256" {
		input.ServerSideEncryption = "AES256"
	}
	if _, err := storage.client.PutObject(ctx, input); err != nil {
		return fmt.Errorf("store attachment: %w", err)
	}
	return nil
}

func (storage *S3BlobStore) Open(ctx context.Context, key string) (io.ReadCloser, error) {
	response, err := storage.client.GetObject(ctx, &s3.GetObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)})
	if err != nil {
		return nil, fmt.Errorf("open attachment: %w", err)
	}
	return response.Body, nil
}

func (storage *S3BlobStore) Delete(ctx context.Context, key string) error {
	if _, err := storage.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(storage.bucket), Key: aws.String(key)}); err != nil {
		return fmt.Errorf("delete attachment: %w", err)
	}
	return nil
}

var allowedImageMimeTypes = map[string]struct{}{
	"image/jpeg": {},
	"image/png":  {},
	"image/webp": {},
	"image/gif":  {},
	"image/avif": {},
}

const (
	maxImageWidth  = 8192
	maxImageHeight = 8192
	maxImagePixels = 25_000_000
)

func IsAllowedImageMime(value string) bool {
	_, allowed := allowedImageMimeTypes[value]
	return allowed
}

func DetectMime(body []byte) (string, error) {
	switch {
	case len(body) >= 3 && bytes.Equal(body[:3], []byte{0xff, 0xd8, 0xff}):
		return "image/jpeg", nil
	case len(body) >= 8 && bytes.Equal(body[:8], []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}):
		return "image/png", nil
	case len(body) >= 6 && (bytes.Equal(body[:6], []byte("GIF87a")) || bytes.Equal(body[:6], []byte("GIF89a"))):
		return "image/gif", nil
	case len(body) >= 12 && bytes.Equal(body[:4], []byte("RIFF")) && bytes.Equal(body[8:12], []byte("WEBP")):
		return "image/webp", nil
	case isAVIF(body):
		return "image/avif", nil
	default:
		return "", fmt.Errorf("file format is not allowed")
	}
}

// ValidateImage verifies the file signature and the image container's declared
// dimensions before the image reaches the virus scanner or object storage. A
// signature alone is not enough: malformed inputs and decompression bombs can
// otherwise claim impractically large dimensions while staying small on disk.
// Only bounded header bytes are required, so upload memory remains capped.
func ValidateImage(body []byte) (string, error) {
	mime, err := DetectMime(body)
	if err != nil {
		return "", err
	}
	width, height, err := imageDimensions(mime, body)
	if err != nil {
		return "", fmt.Errorf("invalid %s image: %w", mime, err)
	}
	if width <= 0 || height <= 0 || width > maxImageWidth || height > maxImageHeight || int64(width)*int64(height) > maxImagePixels {
		return "", fmt.Errorf("image dimensions %dx%d exceed the allowed limit", width, height)
	}
	return mime, nil
}

func imageDimensions(mime string, body []byte) (int, int, error) {
	switch mime {
	case "image/png", "image/gif", "image/jpeg":
		return standardImageDimensions(body)
	case "image/webp":
		return webpDimensions(body)
	case "image/avif":
		return avifDimensions(body)
	default:
		return 0, 0, fmt.Errorf("unsupported image type")
	}
}

func standardImageDimensions(body []byte) (int, int, error) {
	config, _, err := image.DecodeConfig(bytes.NewReader(body))
	if err != nil {
		return 0, 0, fmt.Errorf("cannot decode image header: %w", err)
	}
	return config.Width, config.Height, nil
}

func webpDimensions(body []byte) (int, int, error) {
	for offset := 12; offset+8 <= len(body); {
		chunkType := string(body[offset : offset+4])
		chunkLength := int(binary.LittleEndian.Uint32(body[offset+4 : offset+8]))
		payload := offset + 8
		if chunkLength < 0 || payload+chunkLength > len(body) {
			return 0, 0, fmt.Errorf("invalid WebP chunk")
		}
		chunk := body[payload : payload+chunkLength]
		switch chunkType {
		case "VP8X":
			if len(chunk) < 10 {
				return 0, 0, fmt.Errorf("invalid WebP VP8X chunk")
			}
			return onePlus24(chunk[4:7]), onePlus24(chunk[7:10]), nil
		case "VP8 ":
			if len(chunk) < 10 || !bytes.Equal(chunk[3:6], []byte{0x9d, 0x01, 0x2a}) {
				return 0, 0, fmt.Errorf("invalid WebP VP8 chunk")
			}
			return int(binary.LittleEndian.Uint16(chunk[6:8]) & 0x3fff), int(binary.LittleEndian.Uint16(chunk[8:10]) & 0x3fff), nil
		case "VP8L":
			if len(chunk) < 5 || chunk[0] != 0x2f {
				return 0, 0, fmt.Errorf("invalid WebP VP8L chunk")
			}
			width := 1 + int(chunk[1]) + ((int(chunk[2]) & 0x3f) << 8)
			height := 1 + (int(chunk[2]) >> 6) + (int(chunk[3]) << 2) + ((int(chunk[4]) & 0x0f) << 10)
			return width, height, nil
		}
		offset = payload + chunkLength
		if chunkLength%2 != 0 {
			offset++
		}
	}
	return 0, 0, fmt.Errorf("missing WebP image chunk")
}

func onePlus24(value []byte) int {
	return 1 + int(value[0]) + int(value[1])<<8 + int(value[2])<<16
}

func avifDimensions(body []byte) (int, int, error) {
	// ispe is the ISO-BMFF Image Spatial Extents box. Walk box boundaries
	// instead of merely searching for its byte sequence, so arbitrary data in a
	// nominal AVIF container cannot masquerade as an image declaration.
	var width, height int
	var walk func(int, int, bool) error
	walk = func(start, end int, metaChildren bool) error {
		if metaChildren {
			if start+4 > end {
				return fmt.Errorf("invalid AVIF meta box")
			}
			start += 4 // meta is a FullBox; skip version and flags.
		}
		for offset := start; offset+8 <= end; {
			boxSize := uint64(binary.BigEndian.Uint32(body[offset : offset+4]))
			headerSize := 8
			if boxSize == 1 {
				if offset+16 > end {
					return fmt.Errorf("invalid extended AVIF box")
				}
				boxSize = binary.BigEndian.Uint64(body[offset+8 : offset+16])
				headerSize = 16
			} else if boxSize == 0 {
				boxSize = uint64(end - offset)
			}
			if boxSize < uint64(headerSize) || boxSize > uint64(end-offset) {
				return fmt.Errorf("invalid AVIF box size")
			}
			boxEnd := offset + int(boxSize)
			boxType := string(body[offset+4 : offset+8])
			payloadStart := offset + headerSize
			switch boxType {
			case "ispe":
				if payloadStart+12 > boxEnd {
					return fmt.Errorf("invalid AVIF spatial extents")
				}
				width = int(binary.BigEndian.Uint32(body[payloadStart+4 : payloadStart+8]))
				height = int(binary.BigEndian.Uint32(body[payloadStart+8 : payloadStart+12]))
				return nil
			case "meta":
				if err := walk(payloadStart, boxEnd, true); err != nil {
					return err
				}
			case "iprp", "ipco", "moov", "trak", "mdia", "minf", "stbl":
				if err := walk(payloadStart, boxEnd, false); err != nil {
					return err
				}
			}
			if width > 0 && height > 0 {
				return nil
			}
			offset = boxEnd
		}
		if start != end && start+8 > end {
			return fmt.Errorf("truncated AVIF box")
		}
		return nil
	}
	if err := walk(0, len(body), false); err != nil {
		return 0, 0, err
	}
	if width <= 0 || height <= 0 {
		return 0, 0, fmt.Errorf("missing AVIF spatial extents")
	}
	return width, height, nil
}

// AVIF uses the ISO base media file format. Its mandatory ftyp box identifies
// the file as AVIF when either its major or one of its compatible brands is
// avif (still image) or avis (image sequence).
func isAVIF(body []byte) bool {
	if len(body) < 16 || !bytes.Equal(body[4:8], []byte("ftyp")) {
		return false
	}
	boxSize := uint64(binary.BigEndian.Uint32(body[:4]))
	payloadStart := 8
	if boxSize == 1 {
		if len(body) < 24 {
			return false
		}
		boxSize = binary.BigEndian.Uint64(body[8:16])
		payloadStart = 16
	}
	if boxSize < uint64(payloadStart+8) || boxSize > uint64(len(body)) {
		return false
	}
	brands := body[payloadStart:int(boxSize)]
	if isAVIFBrand(brands[:4]) {
		return true
	}
	for offset := 8; offset+4 <= len(brands); offset += 4 {
		if isAVIFBrand(brands[offset : offset+4]) {
			return true
		}
	}
	return false
}

func isAVIFBrand(brand []byte) bool {
	return bytes.Equal(brand, []byte("avif")) || bytes.Equal(brand, []byte("avis"))
}

var unsafeNameCharacters = regexp.MustCompile(`[^a-zA-Z0-9._-]+`)
var repeatedDash = regexp.MustCompile(`-+`)

func SafeFileName(value string) string {
	name := unsafeNameCharacters.ReplaceAllString(value, "-")
	name = repeatedDash.ReplaceAllString(name, "-")
	name = strings.Trim(name, "-.")
	if name == "" {
		return "attachment"
	}
	if len(name) > DiscordMaxAttachmentFilenameUTF16 {
		extension := path.Ext(name)
		if len(extension) > 0 && len(extension) < DiscordMaxAttachmentFilenameUTF16 {
			stem := strings.TrimSuffix(name, extension)
			name = stem[:DiscordMaxAttachmentFilenameUTF16-len(extension)] + extension
		} else {
			name = name[:DiscordMaxAttachmentFilenameUTF16]
		}
	}
	return name
}

func AttachmentStorageKey(submissionID, uploadID, safeName string) string {
	return "submissions/" + submissionID + "/" + uploadID + "-" + safeName
}

func SHA256(body []byte) string {
	digest := sha256.Sum256(body)
	return fmt.Sprintf("%x", digest[:])
}
