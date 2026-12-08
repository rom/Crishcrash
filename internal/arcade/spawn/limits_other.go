//go:build !linux

package spawn

func setLimits(Spec) error { return nil }
