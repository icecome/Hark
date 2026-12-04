package handlers

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/hark/hark/internal/config"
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
// The client calls this before anything else and uses it to decide which features to draw. This
// instance has no AI and no paid plan, so both are reported off; the ceilings are unlimited
// because the server imposes no quota, and a number that is never enforced would only mislead the
// UI into hiding a control that works.
func (h *Status) Configs(c *gin.Context) {
	cfg := DefaultStatusConfigs(false)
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
