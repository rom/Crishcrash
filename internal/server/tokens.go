package server

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"sync"
	"time"
)

// Session tokens bind a submitted score to a game started on this server.
// Layout before base64url: nonce(16) | startUnixMilli(8) | difficulty(1) | mac(32).
// They are not a full anti cheat system (the game runs on the client), but
// they make naive forged submissions fail and allow a plausibility check of
// score against play time. Tokens are single use.

const (
	nonceLen   = 16
	payloadLen = nonceLen + 8 + 1
	macLen     = 32
	tokenTTL   = 12 * time.Hour
)

var (
	errBadToken     = errors.New("invalid session token")
	errExpiredToken = errors.New("session token expired")
	errUsedToken    = errors.New("session token already used")
)

type tokenIssuer struct {
	key  []byte
	now  func() time.Time
	mu   sync.Mutex
	used map[[nonceLen]byte]time.Time
}

func newTokenIssuer(key []byte) *tokenIssuer {
	return &tokenIssuer{key: key, now: time.Now, used: map[[nonceLen]byte]time.Time{}}
}

func (t *tokenIssuer) mac(p []byte) []byte {
	m := hmac.New(sha256.New, t.key)
	m.Write(p)
	return m.Sum(nil)
}

func (t *tokenIssuer) Issue(difficulty int) (string, error) {
	buf := make([]byte, payloadLen, payloadLen+macLen)
	if _, err := rand.Read(buf[:nonceLen]); err != nil {
		return "", err
	}
	binary.BigEndian.PutUint64(buf[nonceLen:], uint64(t.now().UnixMilli()))
	buf[nonceLen+8] = byte(difficulty)
	buf = append(buf, t.mac(buf)...)
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

type tokenInfo struct {
	nonce      [nonceLen]byte
	start      time.Time
	difficulty int
}

func (t *tokenIssuer) Parse(tok string) (tokenInfo, error) {
	var ti tokenInfo
	if len(tok) > 128 {
		return ti, errBadToken
	}
	b, err := base64.RawURLEncoding.DecodeString(tok)
	if err != nil || len(b) != payloadLen+macLen {
		return ti, errBadToken
	}
	if !hmac.Equal(t.mac(b[:payloadLen]), b[payloadLen:]) {
		return ti, errBadToken
	}
	copy(ti.nonce[:], b[:nonceLen])
	ti.start = time.UnixMilli(int64(binary.BigEndian.Uint64(b[nonceLen:])))
	ti.difficulty = int(b[nonceLen+8])
	now := t.now()
	if now.Sub(ti.start) > tokenTTL {
		return ti, errExpiredToken
	}
	if ti.start.After(now.Add(time.Minute)) {
		return ti, errBadToken
	}
	return ti, nil
}

// Consume marks the token nonce as used; it fails if already used.
func (t *tokenIssuer) Consume(ti tokenInfo) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	if len(t.used) > 4096 {
		for k, exp := range t.used {
			if now.After(exp) {
				delete(t.used, k)
			}
		}
	}
	if _, ok := t.used[ti.nonce]; ok {
		return errUsedToken
	}
	t.used[ti.nonce] = ti.start.Add(tokenTTL)
	return nil
}
