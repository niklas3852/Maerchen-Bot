package portal

import (
	"os"
	"testing"
)

func TestLoadConfigReadsFileBackedSecretsAndProductionCookieDefaults(t *testing.T) {
	temporary := t.TempDir() + "/oauth-secret"
	if err := os.WriteFile(temporary, []byte("discord-oauth-secret\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	config, err := LoadConfig(testEnvironment(map[string]string{
		"NODE_ENV":                         "production",
		"DISCORD_OAUTH_CLIENT_SECRET_FILE": temporary,
		"PORTAL_DISCORD_REDIRECT_URI":      "https://portal.example.test/auth/discord/callback",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if config.DiscordClientSecret != "discord-oauth-secret" || !config.CookieSecure {
		t.Fatalf("unexpected configuration: %#v", config)
	}
}

func TestLoadConfigRejectsAnUnsafeRedirectURI(t *testing.T) {
	_, err := LoadConfig(testEnvironment(map[string]string{
		"PORTAL_DISCORD_REDIRECT_URI": "not-a-url",
	}))
	if err == nil {
		t.Fatal("expected invalid redirect URI to be rejected")
	}
}

func TestLoadConfigRequiresHTTPSForProductionCallbacks(t *testing.T) {
	_, err := LoadConfig(testEnvironment(map[string]string{
		"NODE_ENV": "production",
	}))
	if err == nil {
		t.Fatal("expected an HTTP production callback to be rejected")
	}
}

func testEnvironment(overrides map[string]string) map[string]string {
	values := map[string]string{
		"NODE_ENV":                    "test",
		"DATABASE_URL":                "postgres://portal:password@localhost:5432/portal",
		"DISCORD_APPLICATION_ID":      "123456789",
		"DISCORD_OAUTH_CLIENT_SECRET": "discord-oauth-secret",
		"PORTAL_DISCORD_REDIRECT_URI": "http://127.0.0.1:8080/auth/discord/callback",
		"DISCORD_GUILD_ID":            "123456789",
		"PUBLIC_CHANNEL_ID":           "987654321",
		"S3_ACCESS_KEY_ID":            "test-access-key",
		"S3_SECRET_ACCESS_KEY":        "test-secret-key",
		"S3_BUCKET":                   "maerchen-submissions",
	}
	for key, value := range overrides {
		values[key] = value
	}
	return values
}
