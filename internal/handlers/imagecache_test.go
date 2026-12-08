package handlers

import (
	"testing"
)

// A picture asked for twice is answered once.
func TestImageCacheReturnsWhatWasStored(t *testing.T) {
	c := newImageCache(1 << 20)
	c.put("https://e.test/a.jpg", "image/jpeg", []byte("aa"))

	hit, ok := c.get("https://e.test/a.jpg")
	if !ok {
		t.Fatal("stored picture was not found")
	}
	if string(hit.data) != "aa" || hit.contentType != "image/jpeg" {
		t.Fatalf("got %q %q", hit.data, hit.contentType)
	}
}

func TestImageCacheMissIsReported(t *testing.T) {
	c := newImageCache(1 << 20)
	if _, ok := c.get("https://e.test/none.jpg"); ok {
		t.Fatal("absent key reported as a hit")
	}
}

// The budget is what bounds the cache; the oldest picture is the one to drop.
func TestImageCacheEvictsLeastRecentlyUsed(t *testing.T) {
	c := newImageCache(10)
	c.put("a", "image/jpeg", []byte("1111"))
	c.put("b", "image/jpeg", []byte("2222"))
	if c.len() != 2 {
		t.Fatalf("len = %d", c.len())
	}

	// Reading "a" makes "b" the least recently used, so "b" is the one a third insert must evict.
	if _, ok := c.get("a"); !ok {
		t.Fatal("a missing before eviction")
	}
	c.put("c", "image/jpeg", []byte("3333"))

	if _, ok := c.get("a"); !ok {
		t.Error("a was evicted although b was older")
	}
	if _, ok := c.get("b"); ok {
		t.Error("b survived although it was the least recently used")
	}
	if _, ok := c.get("c"); !ok {
		t.Error("c was not stored")
	}
}

// A picture bigger than the whole budget would evict everything and then be evicted itself, which
// is worse than not caching it at all.
func TestImageCacheRefusesPicturesOverBudget(t *testing.T) {
	c := newImageCache(8)
	c.put("big", "image/jpeg", []byte("123456789"))
	if c.len() != 0 {
		t.Fatalf("oversized picture was stored (len=%d)", c.len())
	}
}

// Re-storing a key must not double-count its bytes: the budget would shrink with every refresh.
func TestImageCacheReplacingAKeyKeepsTheBudgetHonest(t *testing.T) {
	c := newImageCache(10)
	c.put("a", "image/jpeg", []byte("1234"))
	c.put("a", "image/jpeg", []byte("5678"))

	if c.used != 4 {
		t.Fatalf("used = %d, want 4", c.used)
	}
	if c.len() != 1 {
		t.Fatalf("len = %d, want 1", c.len())
	}
}

func TestImageCacheIgnoresEmptyPayloads(t *testing.T) {
	c := newImageCache(10)
	c.put("empty", "image/jpeg", nil)
	if c.len() != 0 {
		t.Fatal("empty payload was stored")
	}
}
