package portal

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"path"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Address                    string
	DatabaseURL                string
	DiscordClientID            string
	DiscordClientSecret        string
	DiscordRedirectURI         string
	SessionSigningSecret       string
	DiscordGuildID             string
	PublicChannelID            string
	CookieSecure               bool
	TrustProxy                 bool
	SessionTTL                 time.Duration
	LoginTTL                   time.Duration
	LoginAttemptsPerMinute     int
	DraftsPerMinute            int
	DraftUpdatesPerMinute      int
	AttachmentChangesPerMinute int
	UploadsPerMinute           int
	SubmitsPerMinute           int
	MaxTextParts               int
	MaxFileBytes               int64
	MaxFilesPerSubmission      int
	MaxTotalAttachmentBytes    int64
	MaxSubmissionCharacters    int
	S3Region                   string
	S3Bucket                   string
	S3Endpoint                 string
	S3ForcePathStyle           bool
	S3ServerSideEncryption     string
	S3AccessKeyID              string
	S3SecretAccessKey          string
	ClamAVAddress              string
	ClamAVRequired             bool
	StaticDir                  string
	FaviconPath                string
	DiscordBotAvatarPath       string
}

func LoadConfig(source map[string]string) (Config, error) {
	get := func(name string) string { return strings.TrimSpace(source[name]) }
	required := func(name string) (string, error) {
		value, err := secretOrValue(name, source)
		if err != nil {
			return "", err
		}
		if value == "" {
			return "", fmt.Errorf("missing required portal configuration: %s", name)
		}
		return value, nil
	}

	databaseURL, err := required("DATABASE_URL")
	if err != nil {
		return Config{}, err
	}
	if _, err := url.ParseRequestURI(databaseURL); err != nil {
		return Config{}, fmt.Errorf("DATABASE_URL must be a valid connection URL: %w", err)
	}
	clientID, err := required("DISCORD_APPLICATION_ID")
	if err != nil {
		return Config{}, err
	}
	clientSecret, err := required("DISCORD_OAUTH_CLIENT_SECRET")
	if err != nil {
		return Config{}, err
	}
	redirectURI, err := required("PORTAL_DISCORD_REDIRECT_URI")
	if err != nil {
		return Config{}, err
	}
	redirect, err := url.ParseRequestURI(redirectURI)
	if err != nil || redirect.Scheme == "" || redirect.Host == "" {
		return Config{}, errors.New("PORTAL_DISCORD_REDIRECT_URI must be an absolute URL")
	}
	if get("NODE_ENV") == "production" && redirect.Scheme != "https" {
		return Config{}, errors.New("PORTAL_DISCORD_REDIRECT_URI must use HTTPS in production")
	}
	sessionSigningSecret, err := required("PORTAL_SESSION_SIGNING_SECRET")
	if err != nil {
		return Config{}, err
	}
	if len(sessionSigningSecret) < 32 {
		return Config{}, errors.New("PORTAL_SESSION_SIGNING_SECRET must contain at least 32 characters")
	}
	guildID, err := required("DISCORD_GUILD_ID")
	if err != nil {
		return Config{}, err
	}
	publicChannelID, err := required("PUBLIC_CHANNEL_ID")
	if err != nil {
		return Config{}, err
	}
	s3AccessKeyID, err := required("S3_ACCESS_KEY_ID")
	if err != nil {
		return Config{}, err
	}
	s3SecretAccessKey, err := required("S3_SECRET_ACCESS_KEY")
	if err != nil {
		return Config{}, err
	}
	s3Bucket, err := required("S3_BUCKET")
	if err != nil {
		return Config{}, err
	}

	sessionTTL, err := durationHours(get("PORTAL_SESSION_TTL_HOURS"), 24*14, "PORTAL_SESSION_TTL_HOURS")
	if err != nil {
		return Config{}, err
	}
	loginTTL, err := durationMinutes(get("PORTAL_LOGIN_TTL_MINUTES"), 10, "PORTAL_LOGIN_TTL_MINUTES")
	if err != nil {
		return Config{}, err
	}
	loginAttempts, err := positiveInt(get("PORTAL_LOGIN_ATTEMPTS_PER_MINUTE"), 10, "PORTAL_LOGIN_ATTEMPTS_PER_MINUTE")
	if err != nil {
		return Config{}, err
	}
	draftsPerMinute, err := positiveInt(get("PORTAL_DRAFTS_PER_MINUTE"), 20, "PORTAL_DRAFTS_PER_MINUTE")
	if err != nil {
		return Config{}, err
	}
	draftUpdatesPerMinute, err := positiveInt(get("PORTAL_DRAFT_UPDATES_PER_MINUTE"), 30, "PORTAL_DRAFT_UPDATES_PER_MINUTE")
	if err != nil {
		return Config{}, err
	}
	attachmentChangesPerMinute, err := positiveInt(get("PORTAL_ATTACHMENT_CHANGES_PER_MINUTE"), 30, "PORTAL_ATTACHMENT_CHANGES_PER_MINUTE")
	if err != nil {
		return Config{}, err
	}
	uploadsPerMinute, err := positiveInt(get("PORTAL_UPLOADS_PER_MINUTE"), 12, "PORTAL_UPLOADS_PER_MINUTE")
	if err != nil {
		return Config{}, err
	}
	submitsPerMinute, err := positiveInt(get("PORTAL_SUBMITS_PER_MINUTE"), 8, "PORTAL_SUBMITS_PER_MINUTE")
	if err != nil {
		return Config{}, err
	}
	maxTextParts, err := positiveInt(get("MAX_TEXT_PARTS"), 20, "MAX_TEXT_PARTS")
	if err != nil {
		return Config{}, err
	}
	// These payload limits intentionally do not read environment variables.
	// Existing deployments may still carry historic 10 MiB/12,000-character
	// values, but no deployment may weaken or accidentally desynchronise the
	// Discord-safe policy enforced by the portal and publication worker.
	maxFileBytes := DiscordMaxAttachmentBytes
	maxFiles := DiscordMaxAttachmentsPerMessage
	maxTotalAttachmentBytes := DiscordMaxTotalAttachmentBytes
	maxCharacters := DiscordMaxEmbedDescriptionUTF16
	cookieSecure, err := boolValue(get("PORTAL_COOKIE_SECURE"), get("NODE_ENV") == "production", "PORTAL_COOKIE_SECURE")
	if err != nil {
		return Config{}, err
	}
	trustProxy, err := boolValue(get("PORTAL_TRUST_PROXY"), false, "PORTAL_TRUST_PROXY")
	if err != nil {
		return Config{}, err
	}
	forcePath, err := boolValue(get("S3_FORCE_PATH_STYLE"), false, "S3_FORCE_PATH_STYLE")
	if err != nil {
		return Config{}, err
	}
	clamRequired, err := boolValue(get("CLAMAV_REQUIRED"), true, "CLAMAV_REQUIRED")
	if err != nil {
		return Config{}, err
	}
	faviconPath, err := optionalPublicImagePath(fallback(get("PORTAL_FAVICON_PATH"), "/images/favicon.svg"), "PORTAL_FAVICON_PATH")
	if err != nil {
		return Config{}, err
	}
	discordBotAvatarPath, err := optionalPublicImagePath(fallback(get("PORTAL_DISCORD_BOT_AVATAR_PATH"), "/images/discord-bot-avatar.jpg"), "PORTAL_DISCORD_BOT_AVATAR_PATH")
	if err != nil {
		return Config{}, err
	}

	return Config{
		Address:                    fallback(get("PORTAL_ADDRESS"), ":8080"),
		DatabaseURL:                databaseURL,
		DiscordClientID:            clientID,
		DiscordClientSecret:        clientSecret,
		DiscordRedirectURI:         redirectURI,
		SessionSigningSecret:       sessionSigningSecret,
		DiscordGuildID:             guildID,
		PublicChannelID:            publicChannelID,
		CookieSecure:               cookieSecure,
		TrustProxy:                 trustProxy,
		SessionTTL:                 sessionTTL,
		LoginTTL:                   loginTTL,
		LoginAttemptsPerMinute:     loginAttempts,
		DraftsPerMinute:            draftsPerMinute,
		DraftUpdatesPerMinute:      draftUpdatesPerMinute,
		AttachmentChangesPerMinute: attachmentChangesPerMinute,
		UploadsPerMinute:           uploadsPerMinute,
		SubmitsPerMinute:           submitsPerMinute,
		MaxTextParts:               maxTextParts,
		MaxFileBytes:               maxFileBytes,
		MaxFilesPerSubmission:      maxFiles,
		MaxTotalAttachmentBytes:    maxTotalAttachmentBytes,
		MaxSubmissionCharacters:    maxCharacters,
		S3Region:                   fallback(get("S3_REGION"), "eu-central-1"),
		S3Bucket:                   s3Bucket,
		S3Endpoint:                 get("S3_ENDPOINT"),
		S3ForcePathStyle:           forcePath,
		S3ServerSideEncryption:     fallback(get("S3_SERVER_SIDE_ENCRYPTION"), "AES256"),
		S3AccessKeyID:              s3AccessKeyID,
		S3SecretAccessKey:          s3SecretAccessKey,
		ClamAVAddress:              fallback(get("CLAMAV_ADDRESS"), fallback(get("CLAMAV_HOST"), "clamav")+":"+fallback(get("CLAMAV_PORT"), "3310")),
		ClamAVRequired:             clamRequired,
		StaticDir:                  get("PORTAL_STATIC_DIR"),
		FaviconPath:                faviconPath,
		DiscordBotAvatarPath:       discordBotAvatarPath,
	}, nil
}

func Environment() map[string]string {
	values := make(map[string]string)
	for _, entry := range os.Environ() {
		key, value, found := strings.Cut(entry, "=")
		if found {
			values[key] = value
		}
	}
	return values
}

func secretOrValue(name string, source map[string]string) (string, error) {
	if file := strings.TrimSpace(source[name+"_FILE"]); file != "" {
		body, err := os.ReadFile(file)
		if err != nil {
			return "", fmt.Errorf("read %s_FILE: %w", name, err)
		}
		return strings.TrimSpace(string(body)), nil
	}
	return strings.TrimSpace(source[name]), nil
}

func durationHours(raw string, fallbackHours int, name string) (time.Duration, error) {
	hours, err := positiveInt(raw, fallbackHours, name)
	if err != nil {
		return 0, err
	}
	return time.Duration(hours) * time.Hour, nil
}

func durationMinutes(raw string, fallbackMinutes int, name string) (time.Duration, error) {
	minutes, err := positiveInt(raw, fallbackMinutes, name)
	if err != nil {
		return 0, err
	}
	return time.Duration(minutes) * time.Minute, nil
}

func positiveInt(raw string, fallbackValue int, name string) (int, error) {
	if raw == "" {
		return fallbackValue, nil
	}
	value, err := strconv.Atoi(raw)
	if err != nil || value < 1 {
		return 0, fmt.Errorf("%s must be a positive integer", name)
	}
	return value, nil
}

func positiveInt64(raw string, fallbackValue int64, name string) (int64, error) {
	if raw == "" {
		return fallbackValue, nil
	}
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || value < 1 {
		return 0, fmt.Errorf("%s must be a positive integer", name)
	}
	return value, nil
}

func optionalPublicImagePath(raw string, name string) (string, error) {
	if raw == "" {
		return "", nil
	}
	parsed, err := url.ParseRequestURI(raw)
	if err != nil {
		return "", fmt.Errorf("%s must be a local path below /images/", name)
	}
	cleanPath := path.Clean(parsed.Path)
	if parsed.IsAbs() || parsed.Host != "" || parsed.RawQuery != "" || parsed.Fragment != "" || parsed.EscapedPath() != parsed.Path || cleanPath != parsed.Path || !strings.HasPrefix(cleanPath, "/images/") {
		return "", fmt.Errorf("%s must be a local path below /images/", name)
	}
	return parsed.String(), nil
}

func boolValue(raw string, fallbackValue bool, name string) (bool, error) {
	if raw == "" {
		return fallbackValue, nil
	}
	value, err := strconv.ParseBool(raw)
	if err != nil {
		return false, fmt.Errorf("%s must be true or false", name)
	}
	return value, nil
}

func fallback(value, fallbackValue string) string {
	if value == "" {
		return fallbackValue
	}
	return value
}
