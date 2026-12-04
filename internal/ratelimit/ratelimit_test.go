package ratelimit

import (
	"testing"
	"time"
)

func TestAllowStopsAtTheLimit(t *testing.T) {
	l := New(3, time.Minute)
	for i := 0; i < 3; i++ {
		if !l.Allow("1.2.3.4") {
			t.Fatalf("attempt %d refused before the limit", i+1)
		}
	}
	if l.Allow("1.2.3.4") {
		t.Fatal("fourth attempt allowed, want refusal")
	}
}

// Keys are independent: one noisy address must not lock out everyone else.
func TestKeysAreIndependent(t *testing.T) {
	l := New(1, time.Minute)
	if !l.Allow("a") {
		t.Fatal("first key refused")
	}
	if l.Allow("a") {
		t.Fatal("first key allowed twice")
	}
	if !l.Allow("b") {
		t.Fatal("second key refused")
	}
}

func TestWindowExpires(t *testing.T) {
	l := New(1, 20*time.Millisecond)
	if !l.Allow("k") {
		t.Fatal("first attempt refused")
	}
	if l.Allow("k") {
		t.Fatal("second attempt allowed inside the window")
	}
	time.Sleep(30 * time.Millisecond)
	if !l.Allow("k") {
		t.Fatal("attempt after the window refused")
	}
}

func TestResetClearsTheKey(t *testing.T) {
	l := New(1, time.Minute)
	_ = l.Allow("k")
	l.Reset("k")
	if !l.Allow("k") {
		t.Fatal("reset did not clear the counter")
	}
}

func TestNilLimiterAllowsEverything(t *testing.T) {
	var l *Limiter
	for i := 0; i < 100; i++ {
		if !l.Allow("k") {
			t.Fatal("nil limiter refused an attempt")
		}
	}
	if got := l.RetryAfter("k"); got != 0 {
		t.Errorf("RetryAfter = %s, want 0", got)
	}
}

func TestRetryAfterReportsRemainingWindow(t *testing.T) {
	l := New(1, time.Minute)
	_ = l.Allow("k")
	if l.RetryAfter("k") <= 0 {
		t.Fatal("blocked key reported no wait")
	}
	if l.RetryAfter("other") != 0 {
		t.Fatal("unseen key reported a wait")
	}
}
