package portal

import (
	"bytes"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"strings"
	"testing"
)

func encodedStandardImage(t *testing.T, format string) []byte {
	t.Helper()
	buffer := &bytes.Buffer{}
	image := image.NewRGBA(image.Rect(0, 0, 3, 2))
	var err error
	switch format {
	case "jpeg":
		err = jpeg.Encode(buffer, image, nil)
	case "png":
		err = png.Encode(buffer, image)
	case "gif":
		err = gif.Encode(buffer, image, nil)
	default:
		t.Fatalf("unknown standard image format %q", format)
	}
	if err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestDetectMimeAcceptsOnlyConfiguredImageFormats(t *testing.T) {
	cases := []struct {
		name string
		body []byte
		mime string
	}{
		{"jpeg", []byte{0xff, 0xd8, 0xff, 0xdb}, "image/jpeg"},
		{"png", []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}, "image/png"},
		{"gif", []byte("GIF89a"), "image/gif"},
		{"webp", append([]byte("RIFFxxxxWEBP"), 0), "image/webp"},
		{"avif with major brand", []byte{0, 0, 0, 20, 'f', 't', 'y', 'p', 'a', 'v', 'i', 'f', 0, 0, 0, 0, 'm', 'i', 'f', '1'}, "image/avif"},
		{"avif with compatible brand", []byte{0, 0, 0, 24, 'f', 't', 'y', 'p', 'm', 'i', 'f', '1', 0, 0, 0, 0, 'm', 'i', 'a', 'f', 'a', 'v', 'i', 'f'}, "image/avif"},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			mime, err := DetectMime(test.body)
			if err != nil || mime != test.mime {
				t.Fatalf("DetectMime() = %q, %v; want %q, nil", mime, err, test.mime)
			}
		})
	}
	if _, err := DetectMime([]byte("<script>alert('not a file')</script>")); err == nil {
		t.Fatal("unexpectedly accepted an unknown file type")
	}
	if _, err := DetectMime([]byte("%PDF-1.7")); err == nil {
		t.Fatal("unexpectedly accepted a PDF")
	}
	if _, err := DetectMime([]byte{0, 0, 0, 20, 'f', 't', 'y', 'p', 'h', 'e', 'i', 'c', 0, 0, 0, 0, 'm', 'i', 'f', '1'}); err == nil {
		t.Fatal("unexpectedly accepted a HEIC file")
	}
	if IsAllowedImageMime("application/pdf") {
		t.Fatal("PDFs must not be accepted as image uploads")
	}
	if !IsAllowedImageMime("image/avif") {
		t.Fatal("AVIF must be accepted as a Discord-compatible image upload")
	}
}

func TestValidateImageRequiresARealContainerAndSafeDimensions(t *testing.T) {
	validJPEG := encodedStandardImage(t, "jpeg")
	validPNG := encodedStandardImage(t, "png")
	validGIF := encodedStandardImage(t, "gif")
	validWebP := []byte{'R', 'I', 'F', 'F', 22, 0, 0, 0, 'W', 'E', 'B', 'P', 'V', 'P', '8', 'X', 10, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0}
	validLosslessWebP := []byte{'R', 'I', 'F', 'F', 17, 0, 0, 0, 'W', 'E', 'B', 'P', 'V', 'P', '8', 'L', 5, 0, 0, 0, 0x2f, 2, 64, 0, 0}
	validAVIF := []byte{
		0, 0, 0, 20, 'f', 't', 'y', 'p', 'a', 'v', 'i', 'f', 0, 0, 0, 0, 'm', 'i', 'f', '1',
		0, 0, 0, 48, 'm', 'e', 't', 'a', 0, 0, 0, 0,
		0, 0, 0, 36, 'i', 'p', 'r', 'p', 0, 0, 0, 28, 'i', 'p', 'c', 'o',
		0, 0, 0, 20, 'i', 's', 'p', 'e', 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 2,
	}
	for name, body := range map[string][]byte{
		"jpeg":          validJPEG,
		"png":           validPNG,
		"gif":           validGIF,
		"webp":          validWebP,
		"lossless webp": validLosslessWebP,
		"avif":          validAVIF,
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := ValidateImage(body); err != nil {
				t.Fatalf("valid %s was rejected: %v", name, err)
			}
		})
	}

	malformedPNG := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a}
	if _, err := ValidateImage(malformedPNG); err == nil {
		t.Fatal("a signature-only PNG was accepted")
	}
	oversizedPNG := []byte{0x89, 'P', 'N', 'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 1, 0, 0, 0, 1, 0, 0}
	if _, err := ValidateImage(oversizedPNG); err == nil {
		t.Fatal("an oversized PNG was accepted")
	}
	if _, err := ValidateImage([]byte{0, 0, 0, 20, 'f', 't', 'y', 'p', 'a', 'v', 'i', 'f', 0, 0, 0, 0, 'm', 'i', 'f', '1'}); err == nil {
		t.Fatal("an AVIF without a bounded image declaration was accepted")
	}
}

func TestSafeFileNameDropsUnsafeCharacters(t *testing.T) {
	if actual := SafeFileName("../../Laterne ✨ im Schnee.png"); actual != "Laterne-im-Schnee.png" {
		t.Fatalf("SafeFileName() = %q", actual)
	}
	if actual := AttachmentStorageKey("submission", "upload", "winter.png"); actual != "submissions/submission/upload-winter.png" {
		t.Fatalf("unexpected storage key: %s", actual)
	}
	if actual := SafeFileName(strings.Repeat("winter", 20) + ".png"); len(actual) != DiscordMaxAttachmentFilenameUTF16 || !strings.HasSuffix(actual, ".png") {
		t.Fatalf("long filename = %q", actual)
	}
	if actual := SafeFileName("winter." + strings.Repeat("x", 150)); len(actual) != DiscordMaxAttachmentFilenameUTF16 {
		t.Fatalf("long extension filename = %q", actual)
	}
}
