#!/usr/bin/env python3
"""Restore a release checkpoint into a disposable local PostgreSQL container.

This never connects to, stops or writes to the production database. The dump
path must be an existing regular file under the root-owned checkpoint folder.
"""
from __future__ import annotations

import argparse, os, subprocess, sys, time, uuid
from pathlib import Path

BACKUP_DIRECTORY = Path('/var/lib/maerchen-bot/release-agent/checkpoints')

def run(*command: str, capture: bool = False) -> str:
    result = subprocess.run(command, check=False, text=True, stdout=subprocess.PIPE if capture else None, stderr=subprocess.PIPE, timeout=180)
    if result.returncode:
        raise RuntimeError(result.stderr.strip()[:500] or 'command failed')
    return result.stdout.strip() if capture else ''

def checkpoint(value: str) -> Path:
    path = Path(value).resolve(strict=True)
    if BACKUP_DIRECTORY not in path.parents or not path.name.startswith('checkpoint-') or path.suffix != '.dump' or not path.is_file() or path.is_symlink():
        raise ValueError('checkpoint must be a regular checkpoint-*.dump inside the root-owned checkpoint directory')
    return path

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--checkpoint', required=True)
    args = parser.parse_args()
    dump = checkpoint(args.checkpoint)
    image = run('docker', 'inspect', '--format', '{{.Config.Image}}', 'maerchen-bot-postgres-1', capture=True)
    if not image.startswith('postgres:'):
        raise RuntimeError('refusing an unexpected PostgreSQL drill image')
    name = 'maerchen-restore-drill-' + uuid.uuid4().hex
    try:
        run('docker', 'run', '-d', '--rm', '--name', name, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', image)
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            ready = subprocess.run(['docker', 'exec', name, 'pg_isready', '-U', 'postgres'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0
            if ready: break
            time.sleep(2)
        else: raise RuntimeError('disposable PostgreSQL did not become ready')
        run('docker', 'cp', str(dump), f'{name}:/tmp/checkpoint.dump')
        # Production dumps retain object ownership for the application role.
        # A freshly started disposable PostgreSQL container only has postgres,
        # so create an inert counterpart before restoring the dump.  This is
        # confined to the temporary drill container and is removed in finally.
        run('docker', 'exec', name, 'psql', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-c', 'CREATE ROLE maerchen NOLOGIN')
        run('docker', 'exec', name, 'pg_restore', '-U', 'postgres', '-d', 'postgres', '--clean', '--if-exists', '/tmp/checkpoint.dump')
        tables = run('docker', 'exec', name, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-c', "SELECT COUNT(*) FROM pg_tables WHERE schemaname = 'public'", capture=True)
        if not tables.isdigit() or int(tables) < 1: raise RuntimeError('restored database contains no public tables')
        print(f'restore drill succeeded for {dump.name}: {tables} public tables')
        return 0
    finally:
        subprocess.run(['docker', 'rm', '-f', name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)

if __name__ == '__main__':
    try: sys.exit(main())
    except Exception as error:
        print(f'restore drill failed safely: {error}', file=sys.stderr); sys.exit(1)
