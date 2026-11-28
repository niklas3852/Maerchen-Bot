package portal

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
)

const discordOAuthIssuer = "https://discord.com"

var ErrDiscordGuildMembershipRequired = errors.New("Discord account is not a member of the configured guild")

type DiscordOAuth struct {
	ClientID     string
	ClientSecret string
	RedirectURI  string
	GuildID      string
	HTTPClient   *http.Client
}

type discordTokenResponse struct {
	AccessToken string `json:"access_token"`
}

type discordUserResponse struct {
	ID            string `json:"id"`
	Username      string `json:"username"`
	GlobalName    string `json:"global_name"`
	Avatar        string `json:"avatar"`
	Discriminator string `json:"discriminator"`
}

func RandomToken(bytes int) (string, error) {
	buffer := make([]byte, bytes)
	if _, err := rand.Read(buffer); err != nil {
		return "", fmt.Errorf("create random token: %w", err)
	}
	return base64.RawURLEncoding.EncodeToString(buffer), nil
}

func HashToken(value string) string {
	digest := sha256.Sum256([]byte(value))
	return base64.RawURLEncoding.EncodeToString(digest[:])
}

func PKCEChallenge(verifier string) string {
	digest := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(digest[:])
}

func (oauth DiscordOAuth) AuthorizationURL(state, verifier string) string {
	query := url.Values{
		"client_id":             {oauth.ClientID},
		"response_type":         {"code"},
		"redirect_uri":          {oauth.RedirectURI},
		"scope":                 {"identify guilds.members.read"},
		"state":                 {state},
		"code_challenge":        {PKCEChallenge(verifier)},
		"code_challenge_method": {"S256"},
		"prompt":                {"consent"},
	}
	return "https://discord.com/oauth2/authorize?" + query.Encode()
}

func (oauth DiscordOAuth) Authenticate(ctx context.Context, code, verifier string) (User, error) {
	client := oauth.HTTPClient
	if client == nil {
		client = http.DefaultClient
	}
	form := url.Values{
		"client_id":     {oauth.ClientID},
		"client_secret": {oauth.ClientSecret},
		"grant_type":    {"authorization_code"},
		"code":          {code},
		"redirect_uri":  {oauth.RedirectURI},
		"code_verifier": {verifier},
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://discord.com/api/oauth2/token", strings.NewReader(form.Encode()))
	if err != nil {
		return User{}, err
	}
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	response, err := client.Do(request)
	if err != nil {
		return User{}, fmt.Errorf("exchange Discord authorization code: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return User{}, fmt.Errorf("Discord token exchange returned %s", response.Status)
	}
	var token discordTokenResponse
	if err := json.NewDecoder(io.LimitReader(response.Body, 64*1024)).Decode(&token); err != nil || token.AccessToken == "" {
		return User{}, fmt.Errorf("decode Discord token response: %w", err)
	}

	profileRequest, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://discord.com/api/v10/users/@me", nil)
	if err != nil {
		return User{}, err
	}
	profileRequest.Header.Set("Authorization", "Bearer "+token.AccessToken)
	profileResponse, err := client.Do(profileRequest)
	if err != nil {
		return User{}, fmt.Errorf("fetch Discord identity: %w", err)
	}
	defer profileResponse.Body.Close()
	if profileResponse.StatusCode != http.StatusOK {
		return User{}, fmt.Errorf("Discord identity request returned %s", profileResponse.Status)
	}
	var profile discordUserResponse
	if err := json.NewDecoder(io.LimitReader(profileResponse.Body, 64*1024)).Decode(&profile); err != nil {
		return User{}, fmt.Errorf("decode Discord identity response: %w", err)
	}
	if profile.ID == "" || profile.Username == "" {
		return User{}, fmt.Errorf("Discord identity response was incomplete")
	}
	if err := oauth.requireGuildMembership(ctx, client, token.AccessToken); err != nil {
		return User{}, err
	}
	tag := profile.GlobalName
	if tag == "" {
		tag = profile.Username
	}
	avatarURL := ""
	if profile.Avatar != "" {
		avatarURL = "https://cdn.discordapp.com/avatars/" + profile.ID + "/" + profile.Avatar + ".png?size=128"
	}
	return User{ID: profile.ID, Tag: tag, AvatarURL: avatarURL}, nil
}

func (oauth DiscordOAuth) requireGuildMembership(ctx context.Context, client *http.Client, accessToken string) error {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://discord.com/api/v10/users/@me/guilds/"+url.PathEscape(oauth.GuildID)+"/member", nil)
	if err != nil {
		return fmt.Errorf("create Discord guild membership request: %w", err)
	}
	request.Header.Set("Authorization", "Bearer "+accessToken)
	response, err := client.Do(request)
	if err != nil {
		return fmt.Errorf("check Discord guild membership: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode == http.StatusNotFound {
		return ErrDiscordGuildMembershipRequired
	}
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("Discord guild membership request returned %s", response.Status)
	}
	return nil
}

func ValidReturnPath(path string) string {
	if path == "" || !strings.HasPrefix(path, "/") || strings.HasPrefix(path, "//") {
		return "/"
	}
	return path
}
