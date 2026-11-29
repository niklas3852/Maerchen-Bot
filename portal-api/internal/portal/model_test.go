package portal

import "testing"

func TestNormalizeEmbedColorUsesChristmasPaletteAndKeepsLegacyColours(t *testing.T) {
	for _, test := range []struct {
		name  string
		input string
		want  string
		valid bool
	}{
		{name: "default", input: "", want: "#B52F52", valid: true},
		{name: "winter blue", input: " #2f6fa3 ", want: "#2F6FA3", valid: true},
		{name: "legacy blurple", input: "#5865f2", want: "#5865F2", valid: true},
		{name: "unsupported", input: "#FFFFFF", want: "#FFFFFF", valid: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			got, valid := NormalizeEmbedColor(test.input)
			if got != test.want || valid != test.valid {
				t.Fatalf("NormalizeEmbedColor(%q) = (%q, %t), want (%q, %t)", test.input, got, valid, test.want, test.valid)
			}
		})
	}
}
