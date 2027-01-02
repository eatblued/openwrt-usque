#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
set -eu
base=/tmp/usque.log
left=200
	data=''
	for file in "$base" "$base.1" "$base.2"; do
		[ -f "$file" ] && [ ! -L "$file" ] || continue
		[ "$(ls -nd "$file" | awk '{ print $3 ":" $2 }')" = 0:1 ] || continue
		part=$(tail -n "$left" "$file") || continue
		[ -n "$part" ] || continue
		data="$part${data:+
$data}"
		left=$((left-$(printf '%s\n' "$part" | wc -l)))
		[ "$left" -gt 0 ] || break
	done
	if [ -n "$data" ]; then printf '%s\n' "$data"; fi
