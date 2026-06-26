require('dotenv').config();
const express = require('express');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3010;

// Load private key to sign responses (used in JWT mode)
const privateKeyPath = path.resolve(process.env.CALLBACK_PRIVATE_KEY_PATH || './keys/callback_private.pem');
let privateKey;

try {
  privateKey = fs.readFileSync(privateKeyPath, 'utf8');
  console.log(`Loaded Callback Private Key from: ${privateKeyPath}`);
} catch (error) {
  console.error('Error loading Callback Private Key:', error.message);
}

// Load public key to verify incoming Co-signer requests
const cosignerPublicKeyPath = path.resolve(process.env.COSIGNER_PUBLIC_KEY_PATH || './keys/cosigner_public.pem');
let cosignerPublicKey;

try {
  cosignerPublicKey = fs.readFileSync(cosignerPublicKeyPath, 'utf8');
  console.log(`Loaded Cosigner Public Key from: ${cosignerPublicKeyPath}`);
} catch (error) {
  console.error('Error loading Cosigner Public Key:', error.message);
}

// Middleware to capture the raw HTTP request body (required to support both plain-text JWTs and JSONs)
app.use(function (req, res, next) {
  req.rawBody = "";
  req.setEncoding("utf8");
  req.on("data", function(chunk) {
    req.rawBody += chunk;
  });
  req.on("end", function () {
    next();
  });
});

// Helper to decode JWT from raw text or JSON wrapper
function decodeJWT(rawBody) {
  const bodyText = rawBody.trim();
  if (bodyText.startsWith('{')) {
    try {
      const parsed = JSON.parse(bodyText);
      return jwt.decode(parsed.token || bodyText);
    } catch (e) {
      return null;
    }
  }
  return jwt.decode(bodyText);
}

// Counter variable to keep track of calls
let callCount = 0;

const limitAmount = parseFloat(process.env.LIMIT_AMOUNT || '10');

// Helper to evaluate transaction rules
function evaluateTransaction(payload) {
  if (!payload) {
    return { action: 'REJECT', rejectionReason: 'Missing payload data' };
  }
  const { txId, amount, asset, destAddress } = payload;

  // Validate destination address
  if (!destAddress || destAddress.trim() === '') {
    return { action: 'REJECT', rejectionReason: 'Destination address is missing' };
  }

  // Validate transaction amount limit globally for all assets
  const numericAmount = parseFloat(amount);
  if (numericAmount > limitAmount) {
    return {
      action: 'REJECT',
      rejectionReason: `Transaction amount ${amount} ${asset} exceeds the limit of ${limitAmount}`
    };
  }

  return { action: 'APPROVE' };
}

// Helper to handle and respond to requests based on payload format
function processAndRespond(req, res, endpointName) {
  callCount++;
  console.log(`\n==============================================`);
  console.log(`[CALL #${callCount}] Received request on: ${endpointName}`);
  console.log(`==============================================`);

  try {
    const rawBody = req.rawBody.trim();
    console.log("Raw Payload:", rawBody);

    // Detect format mode
    const isJsonWrapper = rawBody.startsWith('{');
    let isJwtMode = rawBody.startsWith('eyJ');
    let txData = null;
    let token = null;

    if (isJsonWrapper) {
      try {
        const parsed = JSON.parse(rawBody);
        if (parsed.token && parsed.token.startsWith('eyJ')) {
          isJwtMode = true;
          token = parsed.token;
        } else {
          // Plain JSON request
          txData = parsed;
        }
      } catch (e) {
        console.error("Failed to parse JSON body:", e.message);
      }
    } else if (isJwtMode) {
      token = rawBody;
    }

    // Cryptographically verify incoming request if it is JWT-signed
    if (isJwtMode && token) {
      try {
        txData = jwt.verify(token, cosignerPublicKey, { algorithms: ['RS256'] });
      } catch (verifyError) {
        console.error(`[CALL #${callCount}] JWT verification failed:`, verifyError.message);
        return res.status(401).send("Unauthorized: Invalid JWT signature");
      }
    }

    console.log("Extracted payload data:", txData);

    // Evaluate rules on the extracted transaction payload
    const decision = evaluateTransaction(txData);
    const requestId = txData ? (txData.requestId || txData.txId) : "unknown-request";

    // Build response payload
    const responsePayload = {
      action: decision.action,
      requestId
    };
    if (decision.rejectionReason) {
      responsePayload.rejectionReason = decision.rejectionReason;
    }

    if (isJwtMode) {
      // Respond with signed JWT (Option 1/4/5)
      const signedRes = jwt.sign(
        responsePayload,
        privateKey,
        { algorithm: "RS256" }
      );
      console.log(`[CALL #${callCount}] Responding with signed JWT (${decision.action})`);
      res.type('text/plain').send(signedRes);
    } else {
      // Respond with plain JSON object (Option 2/3)
      console.log(`[CALL #${callCount}] Responding with plain JSON (${decision.action})`);
      res.json(responsePayload);
    }

  } catch (err) {
    console.error("Error processing request:", err.message);
    res.sendStatus(500);
  }
}

// Transaction endpoints: supports both /v2 (Option 1) and no-v2 (Option 2) paths
app.post(["/v2/tx_sign_request", "/tx_sign_request"], (req, res) => {
  processAndRespond(req, res, req.path);
});

// Config change endpoints: supports both /v2 (Option 1) and no-v2 (Option 2) paths
app.post(["/v2/config_change_sign_request", "/config_change_sign_request"], (req, res) => {
  processAndRespond(req, res, req.path);
});

if (require.main === module) {
  app.listen(PORT, '127.0.0.1', () => {
    console.log(`=======================================================`);
    console.log(`Callback Handler listening on port ${PORT} (127.0.0.1)`);
    console.log(`Total calls counter: ${callCount}`);
    console.log(`=======================================================`);
  });
}

module.exports = {
  app,
  processAndRespond,
  evaluateTransaction,
  callCount: () => callCount
};
