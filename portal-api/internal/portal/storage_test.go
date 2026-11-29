package portal

import "testing"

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
	if IsAllowedImageMime("application/pdf") {
		t.Fatal("PDFs must not be accepted as image uploads")
	}
}

func TestSafeFileNameDropsUnsafeCharacters(t *testing.T) {
	if actual := SafeFileName("../../Laterne ✨ im Schnee.png"); actual != "Laterne-im-Schnee.png" {
		t.Fatalf("SafeFileName() = %q", actual)
	}
	if actual := AttachmentStorageKey("submission", "upload", "winter.png"); actual != "submissions/submission/upload-winter.png" {
		t.Fatalf("unexpected storage key: %s", actual)
	}
}
