package portal

import (
	"strconv"
	"testing"
	"time"
)

func TestRateLimiterBlocksUntilItsWindowExpires(t *testing.T) {
	now := time.Date(2026, time.November, 28, 12, 0, 0, 0, time.UTC)
	limiter := newRateLimiter(func() time.Time { return now })
	rule := rateLimitRule{Limit: 2, Window: time.Minute}

	if allowed, _ := limiter.Allow("draft:discord-user", rule); !allowed {
		t.Fatal("first request was rejected")
	}
	if allowed, _ := limiter.Allow("draft:discord-user", rule); !allowed {
		t.Fatal("second request was rejected")
	}
	if allowed, retryAfter := limiter.Allow("draft:discord-user", rule); allowed || retryAfter != time.Minute {
		t.Fatalf("limit was not enforced: allowed=%t retry=%s", allowed, retryAfter)
	}
	now = now.Add(time.Minute)
	if allowed, _ := limiter.Allow("draft:discord-user", rule); !allowed {
		t.Fatal("request was not admitted after the rate-limit window")
	}
}

func TestRateLimiterBoundsUntrustedKeyMemoryAndPrunesExpiredEntries(t *testing.T) {
	now := time.Date(2026, time.November, 28, 12, 0, 0, 0, time.UTC)
	limiter := newRateLimiter(func() time.Time { return now })
	rule := rateLimitRule{Limit: 1, Window: time.Minute}
	for index := 0; index < maxRateLimitEntries; index++ {
		if allowed, _ := limiter.Allow("client-"+strconv.Itoa(index), rule); !allowed {
			t.Fatalf("key %d was rejected before the limiter capacity", index)
		}
	}
	if allowed, _ := limiter.Allow("overflow", rule); allowed {
		t.Fatal("rate limiter accepted an unbounded new key")
	}
	now = now.Add(time.Minute)
	if allowed, _ := limiter.Allow("new-window", rule); !allowed {
		t.Fatal("expired rate-limit entries were not pruned")
	}
}
