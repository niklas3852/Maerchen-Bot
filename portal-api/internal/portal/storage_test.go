package portal

import (
	"strings"
	"testing"
)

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
