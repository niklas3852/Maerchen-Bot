package portal

import (
	"net/url"
	"testing"
)

func TestAuthorizationURLUsesPKCEAndMinimalScope(t *testing.T) {
	oauth := DiscordOAuth{
		ClientID: "123456789", ClientSecret: "must-never-appear", RedirectURI: "https://portal.example.test/auth/discord/callback",
	}
	parsed, err := url.Parse(oauth.AuthorizationURL("state-value", "verifier-value"))
	if err != nil {
		t.Fatal(err)
	}
	query := parsed.Query()
	if parsed.Host != "discord.com" || parsed.Path != "/oauth2/authorize" {
		t.Fatalf("unexpected authorization URL: %s", parsed.String())
	}
	if query.Get("scope") != "identify" || query.Get("response_type") != "code" || query.Get("state") != "state-value" {
		t.Fatalf("unexpected OAuth query: %s", query.Encode())
	}
	if query.Get("code_challenge_method") != "S256" || query.Get("code_challenge") != PKCEChallenge("verifier-value") {
		t.Fatalf("OAuth request did not use PKCE: %s", query.Encode())
	}
	if query.Get("client_secret") != "" {
		t.Fatal("client secret must never be placed in the authorization URL")
	}
}

func TestValidReturnPathRejectsOpenRedirects(t *testing.T) {
	cases := map[string]string{
		"": "/", "dashboard": "/", "//attacker.example": "/", "/einsendungen": "/einsendungen", "/einsendungen?filter=draft": "/einsendungen?filter=draft",
	}
	for input, expected := range cases {
		if actual := ValidReturnPath(input); actual != expected {
			t.Errorf("ValidReturnPath(%q) = %q, want %q", input, actual, expected)
		}
	}
}
