package portal

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"io"
	"path"
	"regexp"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	awsconfig "github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type BlobStore interface {
	Put(ctx context.Context, key string, body io.Reader, contentType string) error
	Open(ctx context.Context, key string) (io.ReadCloser, error)
	Delete(ctx context.Context, key string) error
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
