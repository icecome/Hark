// Package ratelimit throttles repeated failures on the credential endpoints.
//
// The only way into this service is a password, and there is no registration: an administrator
// mints the account. That removes mass sign-up but not guessing, and bcrypt alone (cost 12, about
// 250 ms) only slows a single-threaded attacker to four attempts a second per core. This package
// adds the missing ceiling: a fixed window per key, held in memory because the deployment is one
// process and a restart clearing the counters is acceptable.
package ratelimit

import (
	"sync"
	"time"
)

// Limiter counts attempts per key inside a window.
//
// The zero value is unusable; call New. A nil *Limiter allows everything, which keeps tests and
// callers that do not configure a limit free of nil checks.
type Limiter struct {
	mu      sync.Mutex
	window  time.Duration
	max     int
	entries map[string]*bucket
}

type bucket struct {
	count int
	reset time.Time
}

// New builds a limiter allowing max attempts per window per key.
func New(max int, window time.Duration) *Limiter {
	return &Limiter{max: max, window: window, entries: map[string]*bucket{}}
}

// Allow reports whether one more attempt is permitted for key, and records it.
//
// A rejected attempt does not extend the window: the counter resets at a fixed time so a client
// cannot hold itself out of the service by retrying.
func (l *Limiter) Allow(key string) bool {
	if l == nil {
		return true
	}
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()

	b, ok := l.entries[key]
	if !ok || now.After(b.reset) {
		l.entries[key] = &bucket{count: 1, reset: now.Add(l.window)}
		l.sweepLocked(now)
		return true
	}
	if b.count >= l.max {
		return false
	}
	b.count++
	return true
}

// Reset forgets the key. Called after a successful sign-in so one good password clears the record
// of the guesses that preceded it.
func (l *Limiter) Reset(key string) {
	if l == nil {
		return
	}
	l.mu.Lock()
	delete(l.entries, key)
	l.mu.Unlock()
}

// RetryAfter reports how long the key stays blocked. Zero means it is not blocked.
func (l *Limiter) RetryAfter(key string) time.Duration {
	if l == nil {
		return 0
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	b, ok := l.entries[key]
	if !ok || time.Now().After(b.reset) || b.count < l.max {
		return 0
	}
	return time.Until(b.reset)
}

// sweepLocked drops expired buckets so a long-running instance does not grow one entry per
// address that ever tried to sign in. It runs only when a new bucket is created, which is exactly
// when the map grew.
func (l *Limiter) sweepLocked(now time.Time) {
	if len(l.entries) < 1024 {
		return
	}
	for k, b := range l.entries {
		if now.After(b.reset) {
			delete(l.entries, k)
		}
	}
}
