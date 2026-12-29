// Package snowflake generates identifiers shaped like the ones the client expects.
//
// This is not a stylistic choice. A compatibility client's `isBizId` accepts only a 13-to-19 digit decimal
// string, unpacks a timestamp from its high bits, and rejects anything else. It runs before every
// detail fetch: an entry whose id does not pass makes `fetchEntryDetail` return null, and the
// reading pane reports "entry not found" even though the row is in the database.
//
// The layout follows the same idea: a millisecond timestamp in the high bits, a worker number and
// a per-millisecond sequence in the rest. That keeps ids sortable by creation time and unique
// across concurrent inserts.
package snowflake

import (
	"crypto/rand"
	"encoding/binary"
	"fmt"
	"sync"
	"time"
)

const (
	// Bits are allocated as: 41 timestamp | 10 worker | 12 sequence.
	//
	// 41 bits of milliseconds from the epoch covers about 69 years.
	timestampBits = 41
	workerBits    = 10
	sequenceBits  = 12

	maxWorker   = (1 << workerBits) - 1
	maxSequence = (1 << sequenceBits) - 1

	// Epoch is the point the timestamp counts from. It only needs to be in the past; the client
	// reconstructs a date from the id and accepts anything from 2024 on.
	epoch int64 = 1700000000000 // 2023-11-14, comfortably before any deployment
)

// Generator hands out ids.
type Generator struct {
	mu       sync.Mutex
	worker   int64
	lastMS   int64
	sequence int64
}

// New builds a generator for one worker.
//
// The worker number separates ids made by different processes writing to the same database. A
// single container is worker 0; the value is taken from the process id modulo the worker space so
// two instances started by hand do not collide by default.
func New(worker int) *Generator {
	if worker < 0 || worker > int(maxWorker) {
		worker = 0
	}
	return &Generator{worker: int64(worker)}
}

var (
	sharedOnce sync.Once
	shared     *Generator
)

// Shared returns the process-wide generator, seeded from the os pid.
func Shared() *Generator {
	sharedOnce.Do(func() {
		var buf [2]byte
		seed := 0
		if _, err := rand.Read(buf[:]); err == nil {
			seed = int(binary.BigEndian.Uint16(buf[:]))
		}
		shared = New(seed % int(maxWorker+1))
	})
	return shared
}

// Next returns a new id as a decimal string.
func (g *Generator) Next() string {
	g.mu.Lock()
	defer g.mu.Unlock()

	now := time.Now().UnixMilli()

	if now == g.lastMS {
		g.sequence = (g.sequence + 1) & maxSequence
		if g.sequence == 0 {
			// The sequence for this millisecond is exhausted; wait for the next one. A tight spin
			// is fine: 4096 ids per millisecond is far past anything this service generates.
			for now <= g.lastMS {
				now = time.Now().UnixMilli()
			}
		}
	} else if now < g.lastMS {
		// The clock went backwards (an NTP correction, usually). Keep issuing from the last value
		// rather than producing an id that duplicates one already handed out.
		now = g.lastMS
		g.sequence = (g.sequence + 1) & maxSequence
	} else {
		g.sequence = 0
	}

	g.lastMS = now

	id := ((now - epoch) << (workerBits + sequenceBits)) |
		(g.worker << sequenceBits) |
		g.sequence

	return fmt.Sprintf("%d", id)
}

// NextID is a convenience for callers that do not need a custom generator.
func NextID() string {
	return Shared().Next()
}
