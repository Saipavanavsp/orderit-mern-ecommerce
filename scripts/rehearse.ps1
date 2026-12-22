param([Parameter(Mandatory)][string]$Candidate, [Parameter(Mandatory)][string]$Previous)
$ErrorActionPreference = 'Stop'
$project = 'orderit-drill-' + [guid]::NewGuid().ToString('N').Substring(0,10)
$stack = @('compose','-p',$project,'-f','docker-compose.yml','-f','compose.worker.yml','-f','compose.test.yml','-f','compose.rehearsal.yml')
function Invoke-DrillCompose {
  docker @stack @args
  if ($LASTEXITCODE) { throw 'Isolated compose operation failed' }
}
$env:JWT_ACCESS_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:JWT_REFRESH_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:REHEARSAL_IMAGE = $Candidate
try {
  Invoke-DrillCompose build client admin
  Invoke-DrillCompose up --no-build --pull never -d --wait --wait-timeout 120 api worker client admin
  foreach ($port in 15573,15574) {
    $site = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:$port/"
    if ($site.StatusCode -ne 200 -or $site.Content -notmatch 'id="root"') { throw 'Invalid SPA response' }
    Write-Output "SPA on $port returned 200"
  }
  (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:15501/api/v1/health/ready).StatusCode
  Invoke-DrillCompose exec -T mongo mongosh orderit --quiet --eval 'db.drill.insertOne({_id:1, stock:7})'
  Invoke-DrillCompose stop client admin worker api
  Invoke-DrillCompose exec -T mongo mongodump --db=orderit --archive=/tmp/drill.archive --gzip --quiet
  Invoke-DrillCompose exec -T mongo mongorestore --archive=/tmp/drill.archive --gzip '--nsFrom=orderit.*' '--nsTo=orderit_restore.*' --quiet
  Invoke-DrillCompose exec -T mongo mongosh orderit_restore --quiet --eval 'if (db.drill.findOne({_id:1}).stock !== 7) quit(1)'
  $env:REHEARSAL_IMAGE = $Previous
  Invoke-DrillCompose up --no-build --pull never -d --wait --wait-timeout 120 api
  (Invoke-WebRequest -UseBasicParsing http://127.0.0.1:15501/api/v1/health/ready).StatusCode
  Invoke-DrillCompose exec -T mongo mongosh orderit --quiet --eval 'if (db.drill.findOne({_id:1}).stock !== 7) quit(1)'
  Write-Output 'Isolated restore and API rollback passed'
} finally {
  Invoke-DrillCompose down --volumes
}
