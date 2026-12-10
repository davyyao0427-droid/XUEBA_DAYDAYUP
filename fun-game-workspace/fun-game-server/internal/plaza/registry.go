package plaza

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/redis/go-redis/v9"
	"xueba.local/server/internal/platform/id"
)

const (
	registrationInterval = 5 * time.Second
	registrationTTL      = 15 * time.Second
)

// Registry publishes the node's local room counts for profile-api to discover.
type Registry struct {
	rdb    *redis.Client
	node   NodeInfo
	counts func() (players, rooms int, draining bool)

	publishMu  sync.Mutex
	mu         sync.RWMutex
	leaseUntil time.Time
}

func NewRegistry(rdb *redis.Client, wsURL, adminURL string, counts func() (int, int, bool)) (*Registry, error) {
	if rdb == nil || counts == nil {
		return nil, errors.New("plaza registry requires Redis and node counts")
	}
	if !validEndpoint(wsURL, "ws", "wss") || !validEndpoint(adminURL, "http", "https") {
		return nil, errors.New("invalid advertised plaza address")
	}
	nodeID, err := id.New()
	if err != nil {
		return nil, err
	}
	bootID, err := id.New()
	if err != nil {
		return nil, err
	}
	return &Registry{
		rdb: rdb, counts: counts,
		node: NodeInfo{NodeID: nodeID, BootID: bootID, WSURL: wsURL, AdminURL: adminURL},
	}, nil
}

func (r *Registry) Ready() bool {
	r.mu.RLock()
	defer r.mu.RUnlock()
	return time.Now().Before(r.leaseUntil)
}

func (r *Registry) setLease(until time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.leaseUntil = until
}

// Run registers immediately and retries each heartbeat. The lease expires in Redis
// even when a process exits without the opportunity to unregister.
func (r *Registry) Run(ctx context.Context) {
	ticker := time.NewTicker(registrationInterval)
	defer ticker.Stop()
	defer r.setLease(time.Time{})
	for ctx.Err() == nil {
		r.heartbeat(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (r *Registry) heartbeat(ctx context.Context) {
	// Do not let a heartbeat started before a drain overwrite its advertisement.
	r.publishMu.Lock()
	defer r.publishMu.Unlock()
	node := r.node
	node.Players, node.Rooms, node.Draining = r.counts()
	raw, err := json.Marshal(node)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, nodeTimeout)
	defer cancel()
	// Start the local lease before the network call; it must never outlive Redis's copy.
	until := time.Now().Add(registrationTTL)
	_, err = r.rdb.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
		pipe.Set(ctx, "plaza:node:"+node.NodeID, raw, registrationTTL)
		pipe.SAdd(ctx, "plaza:nodes", node.NodeID)
		return nil
	})
	if err == nil {
		r.setLease(until)
	}
}
