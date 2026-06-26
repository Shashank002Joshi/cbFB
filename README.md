# Fireblocks Co-signer Callback Handler

A simple, secure, and production-ready boilerplate for a Fireblocks Co-signer Callback Handler implemented in Node.js and Express.

This handler validates transaction signing requests from your Fireblocks Co-signer, applies customized validation rules, and responds with a signed approval (`APPROVE`) or rejection (`REJECT`).

---

## Architecture Overview

```mermaid
sequenceDiagram
    participant CoSigner as Fireblocks Co-signer
    participant Callback as Callback Handler (This App)

    Note over CoSigner,Callback: Mutual JWT RS256 Authentication
    CoSigner->>Callback: POST /v2/tx_sign_request (signed with Co-signer Private Key)
    Note over Callback: 1. Verify request using Co-signer Public Key<br/>2. Apply business rules (Amount limit, Asset check)
    Callback->>CoSigner: Returns signed JWT response (signed with Callback Private Key)
    Note over CoSigner: 1. Verify response using Callback Public Key<br/>2. Execute action (APPROVE / REJECT)
```

1. **Request Verification**: The Co-signer sends requests encapsulated inside a JWT. The handler verifies the request signature using the **Co-signer's Public Key**.
2. **Business Rule Evaluation**: The handler inspects the transaction properties (`amount`, `asset`, `operation`, `destAddress`, etc.) and determines whether to allow, reject, or ignore the transaction.
3. **Response Signing**: The handler signs its response payload (containing the decision `APPROVE` or `REJECT`) using its own **Callback Private Key** and returns it as a plain-text JWT string.

---

## Setup Instructions

### 1. Install Dependencies

Install the required Node.js libraries:

```bash
npm install
```

### 2. Generate RSA Key Pairs (For Local Testing)

Run the key generator utility to create RSA 2048-bit keys inside a `./keys` folder:

```bash
npm run generate-keys
```

This generates:
- `keys/cosigner_private.pem` & `keys/cosigner_public.pem` (Simulated Co-signer)
- `keys/callback_private.pem` & `keys/callback_public.pem` (Your Callback Server)

*Note: In production, you will configure your actual Fireblocks Co-signer key pair.*

### 3. Configuration (`.env`)

Configure your environment settings in `.env`. By default, the application is set up to load keys from the `./keys` folder and apply a limit of **10 ETH**:

```env
PORT=3010
COSIGNER_PUBLIC_KEY_PATH=./keys/cosigner_public.pem
CALLBACK_PRIVATE_KEY_PATH=./keys/callback_private.pem

# Simple Transaction Rule limits
LIMIT_AMOUNT=10
LIMIT_ASSET=ETH
```

---

## Running the Application

### Start the Callback Server

Start the Express handler locally:

```bash
npm start
```

This starts the listener on `http://localhost:3010`.

### Expose Server via Cloudflare Tunnel (For Webhooks & Co-signer Integration)

To expose your locally running handler to the internet using a free Cloudflare Tunnel:

```bash
npm run expose
```

This will output a dynamic HTTPS URL (e.g. `https://your-unique-subdomain.trycloudflare.com`). Use this URL as the base URL to link with your Fireblocks Co-signer.

---

## Testing & Verification

To verify that the JWT authentication and business logic work correctly, we have provided an end-to-end mock client script. 

With the server running in one terminal, run the client script in another terminal:

```bash
npm run test-client
```

This will run five test scenarios:
1. **Under Limit Transaction (2 ETH)**: Expects automatic `APPROVE`.
2. **Over Limit Transaction (15 ETH)**: Expects `REJECT` due to exceeding the 10 ETH limit.
3. **Non-limited Asset (20 BTC)**: Expects automatic `APPROVE` (since the limit only applies to ETH).
4. **Missing Destination Address**: Expects `REJECT` because the address is empty.
5. **Forged Signature**: Sends a JWT signed with an untrusted private key. Expects `401 Unauthorized`.

---

## Writing Custom Rules

You can easily modify or expand the transaction validation logic in the `evaluateTransaction` function inside [server.js](file:///Users/sj/callbackhandler/server.js):

```javascript
function evaluateTransaction(payload) {
  const { txId, amount, asset, operation, destAddress } = payload;
  
  // Add your custom logic here:
  // e.g. whitelist checks, multi-factor triggers, external API checks
  
  return {
    action: 'APPROVE' // Or 'REJECT' (with rejectionReason), or 'RETRY'
  };
}
```

---

## Integrating with Fireblocks Co-signer

1. **Deploy your Server**: Deploy this server to a public HTTPS URL (e.g. using ngrok for local dev/testing, or AWS, GCP, etc.).
2. **Configure Co-signer**:
   - Provide your **Callback Public Key** (`keys/callback_public.pem`) to the Co-signer setup configuration.
   - Set the Co-signer's callback URL to `https://your-domain.com/v2/tx_sign_request`.
   - Update the local `COSIGNER_PUBLIC_KEY_PATH` in `.env` to point to the actual **Co-signer Public Key** printed by your Co-signer maintenance tool.
