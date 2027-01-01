param([switch]$Admin, [string]$StudentId)
$ErrorActionPreference = "Stop"
function Read-AccountSecret([string]$Prompt) {
  $secret = Read-Host $Prompt -AsSecureString
  return [System.Net.NetworkCredential]::new("", $secret).Password
}
$previousKey = $env:ENGLISH_TESTS_SERVICE_ROLE_KEY
$previousPassword = $env:ENGLISH_ADMIN_PASSWORD
$previousId = $env:ENGLISH_STUDENT_ID
try {
  if (!$previousKey) {
    $env:ENGLISH_TESTS_SERVICE_ROLE_KEY = Read-AccountSecret "English Tests Supabase service_role key"
  }
  if ($Admin) {
    $env:ENGLISH_ADMIN_PASSWORD = Read-AccountSecret "New admin password (12+ characters)"
    node "$PSScriptRoot/issue-student-id.cjs" --admin
  } else {
    $env:ENGLISH_STUDENT_ID = $StudentId
    node "$PSScriptRoot/issue-student-id.cjs"
  }
  if ($LASTEXITCODE -ne 0) { throw "Account creation failed." }
} finally {
  $env:ENGLISH_TESTS_SERVICE_ROLE_KEY = $previousKey
  $env:ENGLISH_ADMIN_PASSWORD = $previousPassword
  $env:ENGLISH_STUDENT_ID = $previousId
}
