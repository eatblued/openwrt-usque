#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
for file in /tmp/usque.log.2 /tmp/usque.log.1 /tmp/usque.log; do
	[ -f "$file" ] && [ ! -L "$file" ] || continue
	[ "$(ls -nd "$file" | awk '{ print $3 ":" $2 }')" = 0:1 ] || continue
	tail -n 200 "$file"
done | tail -n 200
