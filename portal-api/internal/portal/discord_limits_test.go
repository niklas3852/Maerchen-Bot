package portal

import "testing"

func TestUTF16LengthUsesDiscordCompatibleStringAccounting(t *testing.T) {
	if got := utf16Length("Märchen 🎄"); got != 10 {
		t.Fatalf("utf16Length = %d, want 10", got)
	}
	if got := utf16Length("🎄"); got != 2 {
		t.Fatalf("utf16Length for astral-plane emoji = %d, want 2", got)
	}
}

func TestCombinedDraftTextMatchesPublishedSeparators(t *testing.T) {
	parts := []DraftPartInput{{Content: "  Erstes Kapitel  "}, {Content: "\n\t"}, {Content: "Zweites Kapitel"}}
	if got := combinedDraftText(parts); got != "Erstes Kapitel\n\nZweites Kapitel" {
		t.Fatalf("combined draft text = %q", got)
	}
}
