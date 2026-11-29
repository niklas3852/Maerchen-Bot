package portal

import (
	"sync"
	"time"
)

type rateLimitRule struct {
	Limit  int
	Window time.Duration
}

type rateLimitEntry struct {
	Count     int
	ResetTime time.Time
}

// maxRateLimitEntries bounds memory used for keys derived from untrusted
// client addresses during sustained traffic or an attempted key-space flood.
const maxRateLimitEntries = 10_000

// rateLimiter is process-local by design: Compose runs a single portal API replica.
// Authenticated limits use the stable Discord user ID; login limits use the client IP.
type rateLimiter struct {
	mu      sync.Mutex
	now     func() time.Time
	entries map[string]rateLimitEntry
}

func newRateLimiter(now func() time.Time) *rateLimiter {
	if now == nil {
		now = time.Now
	}
	return &rateLimiter{now: now, entries: make(map[string]rateLimitEntry)}
}

func (limiter *rateLimiter) Allow(key string, rule rateLimitRule) (bool, time.Duration) {
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	now := limiter.now()
	for candidate, stale := range limiter.entries {
		if !stale.ResetTime.After(now) {
			delete(limiter.entries, candidate)
		}
	}
	entry, exists := limiter.entries[key]
	if !exists || !entry.ResetTime.After(now) {
		if !exists && len(limiter.entries) >= maxRateLimitEntries {
			return false, rule.Window
		}
		entry = rateLimitEntry{ResetTime: now.Add(rule.Window)}
	}
	if entry.Count >= rule.Limit {
		return false, entry.ResetTime.Sub(now)
	}
	entry.Count++
	limiter.entries[key] = entry
	return true, 0
}
