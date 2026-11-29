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

func TestLoadConfigRequiresSeparateSessionSigningSecret(t *testing.T) {
	_, err := LoadConfig(testEnvironment(map[string]string{"PORTAL_SESSION_SIGNING_SECRET": ""}))
	if err == nil {
		t.Fatal("expected missing session signing secret to be rejected")
	}
	_, err = LoadConfig(testEnvironment(map[string]string{"PORTAL_SESSION_SIGNING_SECRET": "too-short"}))
	if err == nil {
		t.Fatal("expected short session signing secret to be rejected")
	}
}

func TestLoadConfigRejectsInvalidPortalRateLimits(t *testing.T) {
	for _, name := range []string{
		"PORTAL_UPLOADS_PER_MINUTE",
		"PORTAL_DRAFT_UPDATES_PER_MINUTE",
		"PORTAL_ATTACHMENT_CHANGES_PER_MINUTE",
		"MAX_TEXT_PARTS",
	} {
		t.Run(name, func(t *testing.T) {
			_, err := LoadConfig(testEnvironment(map[string]string{name: "0"}))
			if err == nil {
				t.Fatalf("expected invalid %s to be rejected", name)
			}
		})
	}
}

func TestLoadConfigAppliesDraftAndAttachmentSafetyLimits(t *testing.T) {
	config, err := LoadConfig(testEnvironment(map[string]string{
		"PORTAL_DRAFT_UPDATES_PER_MINUTE":      "23",
		"PORTAL_ATTACHMENT_CHANGES_PER_MINUTE": "17",
		"MAX_TEXT_PARTS":                       "9",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if config.DraftUpdatesPerMinute != 23 || config.AttachmentChangesPerMinute != 17 || config.MaxTextParts != 9 {
		t.Fatalf("draft safety configuration was not applied: %#v", config)
	}
}

func TestLoadConfigKeepsDiscordHardLimitsWhenHistoricEnvironmentValuesExist(t *testing.T) {
	config, err := LoadConfig(testEnvironment(map[string]string{
		"MAX_FILE_BYTES":             "10485760",
		"MAX_FILES_PER_SUBMISSION":   "20",
		"MAX_TOTAL_ATTACHMENT_BYTES": "104857600",
		"MAX_SUBMISSION_CHARACTERS":  "12000",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if config.MaxFileBytes != DiscordMaxAttachmentBytes || config.MaxFilesPerSubmission != DiscordMaxAttachmentsPerMessage || config.MaxTotalAttachmentBytes != DiscordMaxTotalAttachmentBytes || config.MaxSubmissionCharacters != DiscordMaxEmbedDescriptionUTF16 {
		t.Fatalf("Discord limits were configurable: %#v", config)
	}
}

func TestLoadConfigReadsLocalPortalImagePaths(t *testing.T) {
	config, err := LoadConfig(testEnvironment(map[string]string{
		"PORTAL_FAVICON_PATH":            "/images/brand/favicon.png",
		"PORTAL_DISCORD_BOT_AVATAR_PATH": "/images/bots/marmelade.jpg",
	}))
	if err != nil {
		t.Fatal(err)
	}
	if config.FaviconPath != "/images/brand/favicon.png" {
		t.Fatalf("unexpected favicon path: %q", config.FaviconPath)
	}
	if config.DiscordBotAvatarPath != "/images/bots/marmelade.jpg" {
		t.Fatalf("unexpected Discord bot avatar path: %q", config.DiscordBotAvatarPath)
	}
}

func TestLoadConfigRejectsUnsafePortalImagePaths(t *testing.T) {
	for _, value := range []string{"/favicon.svg", "https://cdn.example.test/favicon.png", "/images/../favicon.svg", "/images/favicon.svg?cache=1"} {
		_, err := LoadConfig(testEnvironment(map[string]string{"PORTAL_FAVICON_PATH": value}))
		if err == nil {
			t.Fatalf("expected %q to be rejected", value)
		}
	}
}

func testEnvironment(overrides map[string]string) map[string]string {
	values := map[string]string{
		"NODE_ENV":                      "test",
		"DATABASE_URL":                  "postgres://portal:password@localhost:5432/portal",
		"DISCORD_APPLICATION_ID":        "123456789",
		"DISCORD_OAUTH_CLIENT_SECRET":   "discord-oauth-secret",
		"PORTAL_DISCORD_REDIRECT_URI":   "http://127.0.0.1:8080/auth/discord/callback",
		"PORTAL_SESSION_SIGNING_SECRET": "test-session-signing-secret-with-enough-entropy",
		"DISCORD_GUILD_ID":              "123456789",
		"PUBLIC_CHANNEL_ID":             "987654321",
		"S3_ACCESS_KEY_ID":              "test-access-key",
		"S3_SECRET_ACCESS_KEY":          "test-secret-key",
		"S3_BUCKET":                     "maerchen-submissions",
	}
	for key, value := range overrides {
		values[key] = value
	}
	return values
}
