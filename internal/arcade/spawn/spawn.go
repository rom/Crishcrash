// Package spawn starts game programs inside their own sandbox.
//
// Go cannot run code between fork and exec, so the launcher re-executes
// itself with a hidden subcommand. That short-lived helper process applies
// resource limits, no_new_privs, a Landlock domain limited to the game's
// files and port, and a seccomp filter, and then replaces itself with the
// game binary (execve). Everything it applied is inherited by the game and
// cannot be undone by it.
package spawn

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"syscall"

	"github.com/rom/crishcrash/internal/sandbox"
)

// Subcommand is the hidden argv[1] that selects the helper mode.
const Subcommand = "__sandbox-exec"

const specEnv = "ARCADE_SANDBOX_SPEC"

// Spec describes the program to run and its confinement.
type Spec struct {
	Path string   `json:"path"`
	Args []string `json:"args"` // argv including argv[0]
	Env  []string `json:"env"`
	Dir  string   `json:"dir"` // working directory

	Sandbox   bool     `json:"sandbox"` // apply Landlock + seccomp
	ReadOnly  []string `json:"ro"`
	ReadWrite []string `json:"rw"`
	Execute   []string `json:"exec"`
	BindPorts []int    `json:"bind"`

	MemoryMB  int `json:"memoryMB"`  // RLIMIT_AS, 0 = inherit
	OpenFiles int `json:"openFiles"` // RLIMIT_NOFILE, 0 = inherit
}

// Command returns an *exec.Cmd that runs spec through the helper. self is
// the launcher's own executable.
func Command(self string, spec Spec) (*exec.Cmd, error) {
	b, err := json.Marshal(spec)
	if err != nil {
		return nil, err
	}
	cmd := &exec.Cmd{
		Path: self,
		Args: []string{"arcade-sandbox", Subcommand},
		Env:  []string{specEnv + "=" + base64.StdEncoding.EncodeToString(b)},
		Dir:  spec.Dir,
		SysProcAttr: &syscall.SysProcAttr{
			Setpgid:   true,            // own process group: signals reach the whole game
			Pdeathsig: syscall.SIGKILL, // never outlive the launcher
		},
	}
	return cmd, nil
}

// Main is the helper's entry point. It never returns.
func Main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "arcade sandbox-exec:", err)
		os.Exit(126)
	}
}

func run() error {
	raw := os.Getenv(specEnv)
	if raw == "" {
		return fmt.Errorf("missing %s", specEnv)
	}
	b, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return err
	}
	var spec Spec
	if err := json.Unmarshal(b, &spec); err != nil {
		return err
	}
	if spec.Path == "" || len(spec.Args) == 0 {
		return fmt.Errorf("empty command")
	}
	if err := setLimits(spec); err != nil {
		return err
	}
	if spec.Sandbox {
		log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
		exec := append([]string{spec.Path}, spec.Execute...)
		_, err := sandbox.Apply(sandbox.Options{
			NoNewPrivs: true,
			Landlock:   true,
			Seccomp:    true,
			DropCaps:   true,
			// execve is needed for the final exec; the game may confine
			// itself further with Landlock.
			AllowSpawn: true,
			ReadOnly:   spec.ReadOnly,
			ReadWrite:  spec.ReadWrite,
			Execute:    exec,
			BindPorts:  spec.BindPorts,
			Log:        log,
		})
		if err != nil {
			return err
		}
	}
	if spec.Dir != "" {
		if err := os.Chdir(spec.Dir); err != nil {
			return err
		}
	}
	return syscall.Exec(spec.Path, spec.Args, spec.Env)
}
