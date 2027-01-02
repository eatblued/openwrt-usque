#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-only
# Replace this shell with Usque so procd still supervises the core directly.
set -eu
umask 077
file=/tmp/usque.log
for path in "$file" "$file.1" "$file.2"; do
	[ ! -L "$path" ] || exit 1
	if [ -e "$path" ]; then
		[ -f "$path" ] && [ "$(ls -nd "$path" | awk '{ print $3 ":" $2 }')" = 0:1 ] || exit 1
		chmod 600 "$path"
	fi
done
size=0
if [ -f "$file" ]; then size=$(wc -c < "$file"); fi
dir=$(mktemp -d /var/run/usque-log.XXXXXX)
mkfifo "$dir/out" || { rmdir "$dir"; exit 1; }
LC_ALL=C awk -v file="$file" -v size="$size" '
	NF {
		gsub(/[[:cntrl:]]/, " ")
		sub(/^[0-9]+\/[0-9]+\/[0-9]+ [0-9:.]+ (UTC )?/, "")
		msg=tolower($0)
		level="info"
		if (msg ~ /^\[?(dbg|debug)\]?([ :]|$)/) level="debug"
		else if (msg ~ /^\[?(wrn|warn|warning)\]?([ :]|$)/) level="warn"
		else if (msg ~ /^\[?(inf|info)\]?([ :]|$)/) level="info"
		else if (msg ~ /(^|[^a-z])(err(or)?|fatal|panic|failed|failure)([^a-z]|$)/) level="error"
		else if (msg ~ /(^|[^a-z])(warn(ing)?|retrying|reconnecting)([^a-z]|$)/) level="warn"
		if (msg ~ /token|authorization|cookie|password|credential|secret|bearer|private.key|license.key|headers?[:=]|[?][^ ]*=/)
			$0="[redacted]"
		line=strftime("%Y-%m-%d %H:%M:%S") " " level " " substr($0,1,1200)
		n=length(line)+1
		if (size+n>2097152) {
			close(file)
			if (system("if test -f " file ".1; then mv -f " file ".1 " file ".2 || exit 1; fi; mv -f " file " " file ".1")) next
			size=0
		}
		print line >> file
		fflush(file)
		size+=n
	}' < "$dir/out" &
exec 3>"$dir/out"
rm "$dir/out"
rmdir "$dir"
exec /usr/bin/usque "$@" >&3 2>&1 3>&-
