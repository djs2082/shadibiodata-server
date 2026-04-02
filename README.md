# Shadi Biodata — Payment & Recommendation Backend

Three independent AWS Lambda functions, each fully self-contained with its own Terraform configuration.

---

## Architecture

```
                       ┌─────────────────────────────────────┐
                       │           Frontend (Browser)         │
                       └─────┬─────────────┬────────┬────────┘
                             │             │        │
              PhonePe        │    Razorpay │        │ Religion analysis
                             ▼             ▼        ▼
             ┌───────────────────┐  ┌──────────────────┐  ┌──────────────────┐
             │  API Gateway      │  │  API Gateway     │  │  API Gateway     │
             │  (PhonePe)        │  │  (Razorpay)      │  │  (Recommendation)│
             └────────┬──────────┘  └────────┬─────────┘  └────────┬─────────┘
                      │                      │                      │
                      ▼                      ▼                      ▼
             ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────┐
             │  Lambda          │  │  Lambda          │  │  Lambda          │
             │  phonepe         │  │  razorpay        │  │  recommendation  │
             └────────┬─────────┘  └────────┬─────────┘  └──────────────────┘
                      │                      │                  (AWS Bedrock)
                      └──────────┬───────────┘
                                 ▼
                    ┌────────────────────────┐
                    │  DynamoDB              │
                    │  ShadiBiodataPayments  │
                    │  (shared — payments)   │
                    └────────────────────────┘

  Shared infra (DynamoDB + IAM role)
  deployed once from: server/terraform/

  Each Lambda deployed independently from its own folder:
  server/lambdas/{phonepe,razorpay,recommendation}/
```

---

## Project Structure

```
server/
├── shared/
│   ├── dynamo.mjs              DynamoDB client + dbGet/dbPut helpers
│   └── http.mjs                CORS headers, respond(), parseEvent()
│
├── lambdas/
│   ├── phonepe/
│   │   ├── lambda.mjs          Lambda entry point + routing
│   │   ├── handlers.mjs        initiate / callback / status / health
│   │   ├── token.mjs           OAuth2 token cache + webhook verify
│   │   ├── .env.local          Local dev env vars
│   │   ├── main.tf             Lambda + API Gateway terraform
│   │   ├── variables.tf        Input variables
│   │   └── outputs.tf          API URL outputs
│   │
│   ├── razorpay/
│   │   ├── lambda.mjs          Lambda entry point + routing
│   │   ├── handlers.mjs        initiate / verify / webhook / status / health
│   │   ├── webhook.mjs         HMAC-SHA256 signature verification
│   │   ├── .env.local          Local dev env vars
│   │   ├── main.tf             Lambda + API Gateway terraform
│   │   ├── variables.tf        Input variables
│   │   └── outputs.tf          API URL outputs
│   │
│   └── recommendation/
│       ├── index.js            Lambda handler (AWS Bedrock — religion classification)
│       ├── package.json        Dependencies (@aws-sdk/client-bedrock-runtime)
│       ├── main.tf             Lambda + API Gateway terraform
│       ├── variables.tf        Input variables
│       └── outputs.tf          API URL + invoke curl example
│
├── terraform/                  Shared infrastructure only
│   ├── main.tf                 Provider + locals
│   ├── dynamo.tf               Shared DynamoDB table
│   ├── iam.tf                  Shared IAM role (used by phonepe + razorpay)
│   ├── variables.tf            Shared variables
│   └── outputs.tf              dynamo_table_name, lambda_role_arn
│
├── scripts/
│   ├── build.mjs               esbuild bundler → Lambda zips
│   └── local-runner.mjs        Simulates API Gateway locally
│
├── setup-local-dynamo.mjs      Create DynamoDB table for local dev
├── package.json
└── README.md                   ← You are here
```

---

## Prerequisites

```bash
# Node.js 20+
node -v

# AWS CLI (configured with your IAM user)
aws configure
# Access Key ID: ...
# Secret Access Key: ...
# Default region: ap-south-1
# Output format: json

# Terraform 1.6+
terraform -version

# Docker (for local DynamoDB)
docker -v
```

---

## Local Development

### 1. Install dependencies

```bash
cd server
npm install
```

### 2. Start local DynamoDB

```bash
npm run dynamo:start    # starts Docker container on port 8000
npm run dynamo:setup    # creates ShadiBiodataPayments table
npm run dynamo:gui      # browse at http://localhost:8001
```

### 3. Configure env files

Each gateway has a `.env.local` file. Copy from example and fill in credentials:

```bash
# PhonePe
cp lambdas/phonepe/.env.local.example lambdas/phonepe/.env.local  # if example exists
# or edit directly:
vi lambdas/phonepe/.env.local
```

Required vars for PhonePe:
```
PHONEPE_CLIENT_ID=your_client_id
PHONEPE_CLIENT_SECRET=your_client_secret
PHONEPE_API_BASE=https://api-preprod.phonepe.com/apis/pg-sandbox
REDIRECT_URL=http://localhost:5173/payment-status
FRONTEND_URL=http://localhost:5173
DYNAMODB_ENDPOINT=http://localhost:8000
PAYMENTS_TABLE=ShadiBiodataPayments
```

Required vars for Razorpay:
```
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=your_key_secret
RAZORPAY_WEBHOOK_SECRET=your_webhook_secret
REDIRECT_URL=http://localhost:5173/payment-status
FRONTEND_URL=http://localhost:5173
DYNAMODB_ENDPOINT=http://localhost:8000
PAYMENTS_TABLE=ShadiBiodataPayments
```

### 4. Run locally

```bash
npm run dev:phonepe     # PhonePe on http://localhost:5001
npm run dev:razorpay    # Razorpay on http://localhost:5002
```

### Test endpoints

```bash
# PhonePe — initiate payment
curl -X POST http://localhost:5001/api/payment/initiate \
  -H "Content-Type: application/json" \
  -d '{"amount": 15, "customerName": "Test User", "templateName": "Template One"}'

# Razorpay — initiate payment
curl -X POST http://localhost:5002/api/payment/initiate \
  -H "Content-Type: application/json" \
  -d '{"amount": 15, "customerName": "Test User", "templateName": "Template One"}'

# Health checks
curl http://localhost:5001/api/health
curl http://localhost:5002/api/health
```

---

## Build for AWS Lambda

esbuild bundles each lambda + all shared code into a **single JS file**. `@aws-sdk/*` is excluded — it's built into the Lambda runtime.

```bash
cd server

npm run build              # build both payment lambdas
npm run build:phonepe      # build PhonePe only
npm run build:razorpay     # build Razorpay only
```

Output:
```
dist/
├── phonepe/lambda.js       bundled source
├── phonepe-lambda.zip      upload this to AWS
├── razorpay/lambda.js      bundled source
└── razorpay-lambda.zip     upload this to AWS
```

> The recommendation lambda is **not** bundled by esbuild — its Terraform uses
> `archive_file` to zip `index.js` directly. Run `terraform apply` in that
> folder and it handles the zip automatically.

---

## Deploy to AWS — Step by Step

### Step 1 — Deploy shared infrastructure (DynamoDB + IAM)

This only needs to run once (or when you change `dynamo.tf` / `iam.tf`).

```bash
cd server/terraform

# First time only
terraform init

terraform plan     # preview
terraform apply    # create DynamoDB table + shared IAM role

# Note the outputs — you'll need them for each lambda:
terraform output
# dynamo_table_name = "ShadiBiodataPayments"
# lambda_role_arn   = "arn:aws:iam::123456789:role/shadi-biodata-lambda-role"
```

---

### Step 2 — Deploy PhonePe Lambda

```bash
# 1. Build the zip
cd server
npm run build:phonepe

# 2. Create terraform.tfvars in the lambda folder
cd server/lambdas/phonepe
cat > terraform.tfvars <<EOF
phonepe_client_id      = "your_phonepe_client_id"
phonepe_client_secret  = "your_phonepe_client_secret"
phonepe_api_base       = "https://api-preprod.phonepe.com/apis/pg-sandbox"
redirect_url           = "https://shadibiodata.com/payment-status"
frontend_url           = "https://shadibiodata.com"
dynamo_table_name      = "ShadiBiodataPayments"
lambda_role_arn        = "arn:aws:iam::123456789:role/shadi-biodata-lambda-role"
EOF

# 3. Deploy
terraform init
terraform plan
terraform apply

# 4. Get the API URL
terraform output api_url
# → https://abc123.execute-api.ap-south-1.amazonaws.com
```

**To update after a code change:**

```bash
cd server
npm run build:phonepe

cd lambdas/phonepe
terraform apply   # or use AWS CLI for faster deploy (see below)

# Faster alternative — direct zip upload via AWS CLI:
cd server
npm run build:phonepe && \
  aws lambda update-function-code \
    --function-name shadi-biodata-phonepe \
    --zip-file fileb://dist/phonepe-lambda.zip \
    --region ap-south-1
```

---

### Step 3 — Deploy Razorpay Lambda

```bash
# 1. Build the zip
cd server
npm run build:razorpay

# 2. Create terraform.tfvars in the lambda folder
cd server/lambdas/razorpay
cat > terraform.tfvars <<EOF
razorpay_key_id         = "rzp_live_..."
razorpay_key_secret     = "your_key_secret"
razorpay_webhook_secret = "your_webhook_secret"
redirect_url            = "https://shadibiodata.com/payment-status"
frontend_url            = "https://shadibiodata.com"
dynamo_table_name       = "ShadiBiodataPayments"
lambda_role_arn         = "arn:aws:iam::123456789:role/shadi-biodata-lambda-role"
EOF

# 3. Deploy
terraform init
terraform plan
terraform apply

# 4. Get the API URL
terraform output api_url
# → https://xyz789.execute-api.ap-south-1.amazonaws.com
```

**To update after a code change:**

```bash
cd server
npm run build:razorpay

cd lambdas/razorpay
terraform apply

# Faster — direct zip upload:
cd server
npm run build:razorpay && \
  aws lambda update-function-code \
    --function-name shadi-biodata-razorpay \
    --zip-file fileb://dist/razorpay-lambda.zip \
    --region ap-south-1
```

---

### Step 4 — Deploy Recommendation Lambda

This lambda has its own IAM role (needs Bedrock permissions) and is deployed independently.
The zip is created automatically by Terraform from `index.js` in the same folder.

```bash
cd server/lambdas/recommendation

# Install dependencies (bundled manually for this lambda)
npm install

# Create terraform.tfvars
cat > terraform.tfvars <<EOF
region       = "ap-south-1"
lambda_name  = "shadi-biodata-recommendation"
runtime      = "nodejs20.x"
handler      = "index.handler"
timeout      = 30
memory_size  = 256

environment_variables = {
  MODEL_ID   = "anthropic.claude-3-haiku-20240307-v1:0"
  AWS_REGION = "ap-south-1"
}

cors_allowed_origins = ["https://shadibiodata.com"]
cors_allowed_methods = ["POST", "OPTIONS"]
cors_allowed_headers = ["Content-Type"]
EOF

# Deploy
terraform init
terraform plan
terraform apply

# Get the API URL
terraform output full_api_url
# → https://def456.execute-api.ap-south-1.amazonaws.com/analyze
```

**To update after a code change:**

```bash
cd server/lambdas/recommendation
terraform apply    # re-zips index.js and deploys automatically

# Faster — direct zip upload:
zip lambda.zip index.js
aws lambda update-function-code \
  --function-name shadi-biodata-recommendation \
  --zip-file fileb://lambda.zip \
  --region ap-south-1
```

**Test the recommendation lambda:**

```bash
curl -X POST https://def456.execute-api.ap-south-1.amazonaws.com/analyze \
  -H "Content-Type: application/json" \
  -d '{"full_name": "Dilip Joshi", "gotra": "Kashyap", "nakshatra": "Rohini"}'
# → {"religion":"Hindu"}
```

---

## Deploy All at Once

```bash
cd server

# 1. Build payment lambdas
npm run build

# 2. Deploy shared infra
npm run deploy:shared

# 3. Deploy each lambda (fill terraform.tfvars first)
npm run deploy:phonepe
npm run deploy:razorpay
npm run deploy:recommendation
```

---

## npm Scripts Reference

| Script | Description |
|--------|-------------|
| `npm run dev:phonepe` | Run PhonePe locally on port 5001 |
| `npm run dev:razorpay` | Run Razorpay locally on port 5002 |
| `npm run build` | Build both payment Lambda zips |
| `npm run build:phonepe` | Build PhonePe Lambda zip only |
| `npm run build:razorpay` | Build Razorpay Lambda zip only |
| `npm run deploy:shared` | Deploy shared DynamoDB + IAM (terraform/) |
| `npm run deploy:phonepe` | Deploy PhonePe Lambda (lambdas/phonepe/) |
| `npm run deploy:razorpay` | Deploy Razorpay Lambda (lambdas/razorpay/) |
| `npm run deploy:recommendation` | Deploy Recommendation Lambda (lambdas/recommendation/) |
| `npm run deploy:all` | Deploy shared then all three lambdas |
| `npm run dynamo:start` | Start local DynamoDB (Docker) on port 8000 |
| `npm run dynamo:stop` | Stop local DynamoDB container |
| `npm run dynamo:setup` | Create DynamoDB table locally |
| `npm run dynamo:gui` | Open DynamoDB GUI (local) at http://localhost:8001 |
| `npm run dynamo:gui:aws` | Open DynamoDB GUI (AWS production) at http://localhost:8001 |

---

## View DynamoDB Data

### Local (development)

```bash
npm run dynamo:gui      # http://localhost:8001

# Or via CLI
aws dynamodb scan \
  --table-name ShadiBiodataPayments \
  --endpoint-url http://localhost:8000 \
  --region local --no-cli-pager
```

### AWS (production)

```bash
npm run dynamo:gui:aws  # http://localhost:8001

# All records
aws dynamodb scan \
  --table-name ShadiBiodataPayments \
  --region ap-south-1 --no-cli-pager

# Filter by gateway
aws dynamodb scan \
  --table-name ShadiBiodataPayments \
  --region ap-south-1 \
  --filter-expression "gateway = :g" \
  --expression-attribute-values '{":g": {"S": "razorpay"}}' \
  --no-cli-pager

# Successful payments only
aws dynamodb scan \
  --table-name ShadiBiodataPayments \
  --region ap-south-1 \
  --filter-expression "#s = :status" \
  --expression-attribute-names '{"#s": "status"}' \
  --expression-attribute-values '{":status": {"S": "SUCCESS"}}' \
  --no-cli-pager

# Look up a specific transaction
aws dynamodb get-item \
  --table-name ShadiBiodataPayments \
  --region ap-south-1 \
  --key '{"merchantOrderId": {"S": "ORD_RZP_XXXXXXXXXX"}}' \
  --no-cli-pager
```

---

## Troubleshooting

| Error | Fix |
|-------|-----|
| `Cannot find module 'index'` | Lambda handler must be `lambda.handler` (phonepe/razorpay) or `index.handler` (recommendation) |
| `Cannot connect to local DynamoDB` | Run `npm run dynamo:start` |
| `CORS error` | Add your origin to `FRONTEND_URL` in `.env.local` |
| `PhonePe OAuth failed 401` | Wrong `PHONEPE_CLIENT_ID` or `PHONEPE_CLIENT_SECRET` |
| `Razorpay 401` | Wrong `RAZORPAY_KEY_ID` or `RAZORPAY_KEY_SECRET` |
| `Invalid webhook signature` | `RAZORPAY_WEBHOOK_SECRET` doesn't match Razorpay Dashboard |
| `dynamoOk: false` | DynamoDB not running locally, or Lambda missing IAM DynamoDB permission |
| `Bedrock AccessDeniedException` | IAM role missing `bedrock:InvokeModel` — re-apply recommendation terraform |
| `terraform init` fails | Run `terraform init -upgrade` to refresh provider cache |
| `filebase64sha256: no such file` | Build the zip first (`npm run build:phonepe`) before running terraform |
