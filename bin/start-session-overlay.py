#!/usr/bin/env python3
"""Exec the overlay with a Linux parent-death signal tied to Caelestia."""

import ctypes
import os
import signal
import sys


def main(parent, overlay):
    prctl = ctypes.CDLL(None, use_errno=True).prctl
    prctl.argtypes = [ctypes.c_int, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_ulong]
    parent_death_signal = 1  # PR_SET_PDEATHSIG
    if prctl(parent_death_signal, signal.SIGTERM, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "Could not bind Christmas Overlay to its parent")
    # Caelestia may have died before the signal was armed.
    if os.getppid() != parent:
        return
    os.execlp("quickshell", "quickshell", "--path", overlay, "--no-duplicate", "--no-color")


if __name__ == "__main__":
    main(int(sys.argv[1]), sys.argv[2])
