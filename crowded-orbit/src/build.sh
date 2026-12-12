#!/usr/bin/env sh
# Rebuilds ../index.html from the parts in this folder.
set -e
cd "$(dirname "$0")"
{ cat head.html body.html; echo '<script>'; sed -n '/MODEL START/,/MODEL END/p' model.js | sed 's/^const MB=/var MB=/'; cat app.js; echo '</script></body></html>'; } > ../index.html
node -e "const s=require('fs').readFileSync('../index.html','utf8');new Function(s.split('<script>').pop().split('</script>')[0]);console.log('ok',s.length)"
