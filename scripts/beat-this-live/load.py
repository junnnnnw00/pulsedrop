"""Load a Beat This! Live checkpoint without executing arbitrary pickled code (weights_only)."""
import sys, torch, pathlib
torch.serialization.add_safe_globals([(pathlib.PosixPath, 'pathlib.PosixPath')])

def load(path):
    return torch.load(path, map_location='cpu', weights_only=True)
