package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/riven/riven/internal/config"
)

// Status answers the configuration probe.
type Status struct {
	cfg *config.Config
}

// NewStatus wires the status handlers.
func NewStatus(cfg *config.Config) *Status {
	return &Status{cfg: cfg}
}

// Configs answers GET /status/configs.
//
// The client calls this before anything else and uses it to decide whether AI exists, whether a
// paid plan is on offer, and how many subscriptions it may create. Reporting PAYMENT_ENABLED false
// with unlimited ceilings is what makes every feature available without a gate: there is no gate
// to bypass because the server does not impose one.
func (h *Status) Configs(c *gin.Context) {
	cfg := DefaultStatusConfigs(true)
	// Point the client at the configured RSSHub instance so rsshub:// links resolve.
	c.JSON(http.StatusOK, gin.H{"code": 0, "data": cfg})
}

// Health is the container probe. It never touches the database: a health check that depends on the
// database turns a slow migration into a restart loop.
func (h *Status) Health(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":         "ok",
		"fetchInterval":  h.cfg.FetchInterval.String(),
		"rsshubInstance": h.cfg.RSSHubInstance,
	})
}
