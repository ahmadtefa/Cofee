#!/bin/sh
# ينزّل صور الشاشات من آخر تشغيل CI ناجح لفروع المطعم.
# الاستخدام: sh scripts/fetch-ci-shots.sh [run_id]
set -e
TOK=$(cat /home/sandbox/.vault/github-token-ahmadtefa-cofee-cf74fc/password)
REPO=ahmadtefa/Cofee
RUN=${1:-$(curl -s -H "Authorization: Bearer $TOK" "https://api.github.com/repos/$REPO/actions/runs?per_page=20" \
  | python3 -c "import sys,json;rs=[r for r in json.load(sys.stdin)['workflow_runs'] if r['name']=='CI' and r['conclusion']=='success'];print(rs[0]['id'] if rs else '')")}
[ -z "$RUN" ] && { echo "مفيش تشغيل CI ناجح"; exit 1; }
echo "run=$RUN"
ART=$(curl -s -H "Authorization: Bearer $TOK" "https://api.github.com/repos/$REPO/actions/runs/$RUN/artifacts" \
  | python3 -c "import sys,json;a=[x for x in json.load(sys.stdin)['artifacts'] if x['name']=='app-screenshots'];print(a[0]['id'] if a else '')")
[ -z "$ART" ] && { echo "مفيش artifact app-screenshots"; exit 1; }
mkdir -p /tmp/shots-dl && rm -f /tmp/shots-dl/*.zip
curl -sL -H "Authorization: Bearer $TOK" "https://api.github.com/repos/$REPO/actions/artifacts/$ART/zip" -o /tmp/shots-dl/shots.zip
cd /tmp/shots-dl && unzip -oq shots.zip -d out && find out -name 'restaurant-*.png' | sort
