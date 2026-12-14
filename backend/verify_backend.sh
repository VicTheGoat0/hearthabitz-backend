#!/bin/bash

# Configuration
API_URL="http://localhost:3000/api"
EMAIL="testuser_$(date +%s)@example.com"
PASSWORD="testpassword123"

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

echo "=========================================="
echo "🚀 Starting HeartHabitz Backend Verification"
echo "Target: $API_URL"
echo "Test User: $EMAIL"
echo "=========================================="

node -e "require('speakeasy');" >/dev/null 2>&1 || {
  echo -e "${RED}FAILED${NC} - 'speakeasy' not found. Run: npm install"
  exit 1
}

SERVER_STATUS=$(curl -s -o /dev/null -w "%{http_code}" "$API_URL" || true)
if [[ "$SERVER_STATUS" == "000" ]]; then
  echo -e "${RED}FAILED${NC} - Backend not reachable at $API_URL"
  echo "Start Postgres: cd backend && docker compose up -d"
  echo "Start API:      cd backend && npm start"
  exit 1
fi

json_get() {
  local json="$1"
  local key="$2"
  node -e "const obj=JSON.parse(process.argv[1]);const k=process.argv[2];process.stdout.write(obj?.[k]===undefined?'':String(obj[k]));" "$json" "$key"
}

totp_for_secret() {
  local secret="$1"
  node -e "const speakeasy=require('speakeasy');console.log(speakeasy.totp({secret:process.argv[1],encoding:'base32'}));" "$secret"
}

# 1. Register
echo -n "1. Testing /register ... "
REGISTER_RES=$(curl -s -X POST "$API_URL/register" \
  -H "Content-Type: application/json" \
  -d "{\"username\": \"$EMAIL\", \"password\": \"$PASSWORD\"}")

if echo "$REGISTER_RES" | grep -q "mfaSetupRequired"; then
  echo -e "${GREEN}PASSED${NC}"
  REGISTER_MFA_SESSION=$(json_get "$REGISTER_RES" "mfaSessionToken")
  MANUAL_ENTRY_KEY=$(json_get "$REGISTER_RES" "manualEntryKey")
else
  echo -e "${RED}FAILED${NC}"
  echo "Response: $REGISTER_RES"
  exit 1
fi

# 2. Login
echo -n "2. Testing /login ... "
LOGIN_RES=$(curl -s -X POST "$API_URL/login" \
  -H "Content-Type: application/json" \
  -d "{\"username\": \"$EMAIL\", \"password\": \"$PASSWORD\"}")

if echo "$LOGIN_RES" | grep -q "MFA verification required"; then
  echo -e "${GREEN}PASSED${NC}"
  LOGIN_MFA_SESSION=$(json_get "$LOGIN_RES" "mfaSessionToken")
else
  echo -e "${RED}FAILED${NC}"
  echo "Response: $LOGIN_RES"
  exit 1
fi

if [[ -z "$MANUAL_ENTRY_KEY" ]]; then
  echo -e "${RED}FAILED${NC} - missing manualEntryKey from /register"
  exit 1
fi

MFA_SESSION="${REGISTER_MFA_SESSION:-$LOGIN_MFA_SESSION}"
if [[ -z "$MFA_SESSION" ]]; then
  echo -e "${RED}FAILED${NC} - missing mfaSessionToken from /register and /login"
  exit 1
fi

# 3. MFA Verify
OTP_CODE="$(totp_for_secret "$MANUAL_ENTRY_KEY")"
echo -n "3. Testing /mfa/verify ... "
VERIFY_RES=$(curl -s -X POST "$API_URL/mfa/verify" \
  -H "Content-Type: application/json" \
  -d "{\"username\": \"$EMAIL\", \"mfaSessionToken\": \"$MFA_SESSION\", \"otpCode\": \"$OTP_CODE\"}")

SESSION_TOKEN=$(json_get "$VERIFY_RES" "token")
if [[ -n "$SESSION_TOKEN" ]]; then
  echo -e "${GREEN}PASSED${NC}"
else
  echo -e "${RED}FAILED${NC}"
  echo "Response: $VERIFY_RES"
  exit 1
fi

# 4. Submit data
echo -n "4. Testing /data ... "
NOW_ISO=$(node -e "console.log(new Date().toISOString())")
DATA_RES=$(curl -s -X POST "$API_URL/data" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $SESSION_TOKEN" \
  -d "{\"payload\": {\"loginTimestamp\": \"$NOW_ISO\", \"objects\": []}}")

if echo "$DATA_RES" | grep -q "Data saved successfully"; then
  echo -e "${GREEN}PASSED${NC} (Submission 1)"
else
  echo -e "${RED}FAILED${NC}"
  echo "Response: $DATA_RES"
  exit 1
fi

echo -n "4b. Testing /data (Upsert - Submission 2) ... "
DATA_RES_2=$(curl -s -X POST "$API_URL/data" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $SESSION_TOKEN" \
  -d "{\"payload\": {\"loginTimestamp\": \"$NOW_ISO\", \"objects\": [{\"test\": \"upsert\"}]}}")

if echo "$DATA_RES_2" | grep -q "Data saved successfully"; then
  echo -e "${GREEN}PASSED${NC} (Submission 2 - Overwrote successfully)"
else
  echo -e "${RED}FAILED${NC} (Upsert failed)"
  echo "Response: $DATA_RES_2"
  exit 1
fi

echo "=========================================="
echo -e "${GREEN}✅ End-to-End Verification Complete${NC}"
