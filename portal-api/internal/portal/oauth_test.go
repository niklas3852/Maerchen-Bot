package portal

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (fn roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return fn(request)
}

func TestAuthorizationURLUsesPKCEAndRequiredScopes(t *testing.T) {
	oauth := DiscordOAuth{
		ClientID: "123456789", ClientSecret: "must-never-appear", RedirectURI: "https://portal.example.test/auth/discord/callback", GuildID: "987654321",
	}
	parsed, err := url.Parse(oauth.AuthorizationURL("state-value", "verifier-value"))
	if err != nil {
		t.Fatal(err)
	}
	query := parsed.Query()
	if parsed.Host != "discord.com" || parsed.Path != "/oauth2/authorize" {
		t.Fatalf("unexpected authorization URL: %s", parsed.String())
	}
	if query.Get("scope") != "identify guilds.members.read" || query.Get("response_type") != "code" || query.Get("state") != "state-value" {
		t.Fatalf("unexpected OAuth query: %s", query.Encode())
	}
	if query.Get("code_challenge_method") != "S256" || query.Get("code_challenge") != PKCEChallenge("verifier-value") {
		t.Fatalf("OAuth request did not use PKCE: %s", query.Encode())
	}
	if query.Get("client_secret") != "" {
		t.Fatal("client secret must never be placed in the authorization URL")
	}
}

func TestAuthenticateRejectsAccountsOutsideTheConfiguredGuild(t *testing.T) {
	oauth := DiscordOAuth{
		ClientID: "123456789", ClientSecret: "must-never-appear", RedirectURI: "https://portal.example.test/auth/discord/callback", GuildID: "987654321",
		HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.Header.Get("Authorization") != "Bearer access-token" && request.URL.Path != "/api/oauth2/token" {
				t.Fatalf("unexpected authorization header: %q", request.Header.Get("Authorization"))
			}
			var body string
			switch request.URL.Path {
			case "/api/oauth2/token":
				body = `{"access_token":"access-token"}`
			case "/api/v10/users/@me":
				body = `{"id":"discord-user","username":"Winterfeder"}`
			case "/api/v10/users/@me/guilds/987654321/member":
				return &http.Response{StatusCode: http.StatusNotFound, Status: "404 Not Found", Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{}`)), Request: request}, nil
			default:
				t.Fatalf("unexpected Discord endpoint: %s", request.URL.Path)
			}
			return &http.Response{StatusCode: http.StatusOK, Status: "200 OK", Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
		})},
	}

	_, err := oauth.Authenticate(context.Background(), "authorization-code", "verifier")
	if !errors.Is(err, ErrDiscordGuildMembershipRequired) {
		t.Fatalf("Authenticate() error = %v, want ErrDiscordGuildMembershipRequired", err)
	}
}

func TestAuthenticateAcceptsMembersOfTheConfiguredGuild(t *testing.T) {
	oauth := DiscordOAuth{
		ClientID: "123456789", ClientSecret: "must-never-appear", RedirectURI: "https://portal.example.test/auth/discord/callback", GuildID: "987654321",
		HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			var body string
			switch request.URL.Path {
			case "/api/oauth2/token":
				body = `{"access_token":"access-token"}`
			case "/api/v10/users/@me":
				body = `{"id":"discord-user","username":"Winterfeder","global_name":"Winterfeder"}`
			case "/api/v10/users/@me/guilds/987654321/member":
				body = `{}`
			default:
				t.Fatalf("unexpected Discord endpoint: %s", request.URL.Path)
			}
			return &http.Response{StatusCode: http.StatusOK, Status: "200 OK", Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
		})},
	}

	user, err := oauth.Authenticate(context.Background(), "authorization-code", "verifier")
	if err != nil || user.ID != "discord-user" || user.Tag != "Winterfeder" {
		t.Fatalf("Authenticate() = %#v, %v; want authenticated configured-guild member", user, err)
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
