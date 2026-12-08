package handlers

// A bounded in-memory cache for proxied pictures.
//
// The proxy exists because three CDNs refuse a request whose Referer is not the publisher's
// origin, so every one of their pictures has to travel to this server first. Without a cache that
// path is paid again on every render: the same Weibo photo is fetched when the timeline opens,
// again when the reader scrolls back to it, again after a reload, and again on any device whose
// browser cache is empty. On a link whose round trip to this server is slow, that repeats the
// most expensive part of the page for data the server already had.
//
// The cache is keyed by the upstream address and holds decoded bytes, not bodies: an entry has to
// survive its first reader closing the connection, which a streamed body cannot do.
//
// Nothing here is persisted. A restart empties it, and that is deliberate — the pictures are
// rebuildable from their sources, and a disk cache would need an eviction policy and a size budget
// against a volume this project treats as the reader's own data.

import (
	"container/list"
	"sync"
)

// imageCacheBudget is the number of bytes the cache may hold.
//
// 64 MiB covers roughly a thousand Weibo thumbnails at the /mw690/ size this server asks for
// (about 44 KB each, measured), which is several screens of any timeline. The instance has 6 GB
// and a distroless runtime with nothing else in memory, so this is a small fraction of what is
// available; it is capped anyway so a feed of full-size photos cannot grow it without bound.
const imageCacheBudget = 64 << 20

// imageCacheEntry is one cached picture.
type imageCacheEntry struct {
	key         string
	contentType string
	data        []byte
}

// imageCache is a least-recently-used map with a byte budget.
//
// LRU rather than time-based expiry: what the reader is looking at now is what they are likely to
// look at again, and a timeline's pictures cluster in time. A picture that falls out of the tail is
// one that has not been asked for since 64 MiB of other pictures were.
type imageCache struct {
	mu     sync.Mutex
	budget int
	used   int
	order  *list.List // front = most recently used
	items  map[string]*list.Element
}

func newImageCache(budget int) *imageCache {
	return &imageCache{
		budget: budget,
		order:  list.New(),
		items:  make(map[string]*list.Element),
	}
}

// get returns a cached picture and marks it as recently used.
//
// The bytes are returned as they are stored: the caller only writes them out, and copying a picture
// on every hit would give back most of what the cache saves.
func (c *imageCache) get(key string) (imageCacheEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()

	el, ok := c.items[key]
	if !ok {
		return imageCacheEntry{}, false
	}
	c.order.MoveToFront(el)
	return el.Value.(imageCacheEntry), true
}

// put stores a picture, evicting from the tail until it fits.
//
// A picture larger than the whole budget is not stored: it would evict everything else and then be
// evicted itself by the next one, which makes the cache thrash instead of helping.
func (c *imageCache) put(key, contentType string, data []byte) {
	if len(data) == 0 || len(data) > c.budget {
		return
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	if el, ok := c.items[key]; ok {
		c.used -= len(el.Value.(imageCacheEntry).data)
		c.order.Remove(el)
		delete(c.items, key)
	}

	for c.used+len(data) > c.budget && c.order.Len() > 0 {
		tail := c.order.Back()
		if tail == nil {
			break
		}
		entry := tail.Value.(imageCacheEntry)
		c.used -= len(entry.data)
		c.order.Remove(tail)
		delete(c.items, entry.key)
	}

	c.items[key] = c.order.PushFront(imageCacheEntry{
		key:         key,
		contentType: contentType,
		data:        data,
	})
	c.used += len(data)
}

// len reports how many pictures are held, for tests and diagnostics.
func (c *imageCache) len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.order.Len()
}
