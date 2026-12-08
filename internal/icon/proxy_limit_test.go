package icon

import (
	"context"
	"testing"
	"time"
)

// The limiter must admit exactly its capacity and make the next caller wait.
func TestProxySlotsBoundConcurrentFetches(t *testing.T) {
	if cap(proxySlots) != proxyConcurrency {
		t.Fatalf("limiter capacity = %d, want %d", cap(proxySlots), proxyConcurrency)
	}

	// Fill every slot the way a screen full of pictures would.
	for i := 0; i < proxyConcurrency; i++ {
		if err := acquireProxySlot(context.Background()); err != nil {
			t.Fatalf("acquiring slot %d: %v", i, err)
		}
	}

	// One more caller has to wait rather than run past the limit.
	waited := make(chan error, 1)
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		waited <- acquireProxySlot(ctx)
	}()

	select {
	case err := <-waited:
		t.Fatalf("a %dth caller was admitted immediately (err=%v)", proxyConcurrency+1, err)
	case <-time.After(50 * time.Millisecond):
		// Still blocked, which is the expected state.
	}

	releaseProxySlot()
	if err := <-waited; err != nil {
		t.Fatalf("caller was not admitted after a slot freed: %v", err)
	}

	// Drain what this test holds, leaving the package-level limiter as it was found.
	for i := 0; i < proxyConcurrency; i++ {
		releaseProxySlot()
	}
	if held := len(proxySlots); held != 0 {
		t.Fatalf("limiter left %d slots held", held)
	}
}

// A caller whose deadline passes while queued gets its context error, not a slot it never reached.
func TestProxySlotWaitHonoursTheContext(t *testing.T) {
	for i := 0; i < proxyConcurrency; i++ {
		_ = acquireProxySlot(context.Background())
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	if err := acquireProxySlot(ctx); err == nil {
		t.Fatal("queued caller was admitted after its deadline")
	}

	for i := 0; i < proxyConcurrency; i++ {
		releaseProxySlot()
	}
	if held := len(proxySlots); held != 0 {
		t.Fatalf("limiter left %d slots held", held)
	}
}

// The picture timeout is the browser's patience, not the server's. Fifteen seconds was long enough
// for one stalled CDN to hang a whole screen.
func TestProxyTimeoutIsShortEnoughToFailFast(t *testing.T) {
	if ProxyTimeout > 5*time.Second {
		t.Fatalf("ProxyTimeout = %v, want at most 5s", ProxyTimeout)
	}
}
