//go:build linux

package spawn

import "golang.org/x/sys/unix"

func setLimits(spec Spec) error {
	set := func(res int, v uint64) error {
		return unix.Setrlimit(res, &unix.Rlimit{Cur: v, Max: v})
	}
	if err := set(unix.RLIMIT_CORE, 0); err != nil {
		return err
	}
	if spec.MemoryMB > 0 {
		if err := set(unix.RLIMIT_AS, uint64(spec.MemoryMB)<<20); err != nil {
			return err
		}
	}
	if spec.OpenFiles > 0 {
		if err := set(unix.RLIMIT_NOFILE, uint64(spec.OpenFiles)); err != nil {
			return err
		}
	}
	// No single file written by a game may exceed 256 MiB.
	return set(unix.RLIMIT_FSIZE, 256<<20)
}
