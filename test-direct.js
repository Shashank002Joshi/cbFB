require('dotenv').config();
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const { processAndRespond } = require('./server.js');

// Paths to keys
const cosignerPrivKeyPath = path.resolve('./keys/cosigner_private.pem');
const callbackPubKeyPath = path.resolve('./keys/callback_public.pem');

let cosignerPrivKey;
let callbackPubKey;
let failures = 0;

try {
  cosignerPrivKey = fs.readFileSync(cosignerPrivKeyPath, 'utf8');
  callbackPubKey = fs.readFileSync(callbackPubKeyPath, 'utf8');
} catch (error) {
  console.error('[ERROR] Could not load keys for the test runner.');
  process.exit(1);
}

// In-process mock request / response processor
function mockProcessAndRespond(rawBody, endpointPath) {
  return new Promise((resolve) => {
    let responseStatus = 200;
    let contentType = 'application/json';
    let responseBody = '';

    const req = {
      rawBody: rawBody,
      path: endpointPath
    };

    const res = {
      status: function (code) {
        responseStatus = code;
        return this;
      },
      sendStatus: function (code) {
        responseStatus = code;
        resolve({
          statusCode: responseStatus,
          body: ''
        });
        return this;
      },
      type: function (typeStr) {
        contentType = typeStr;
        return this;
      },
      send: function (body) {
        responseBody = body;
        resolve({
          statusCode: responseStatus,
          headers: { 'content-type': contentType },
          body: responseBody
        });
        return this;
      },
      json: function (bodyObj) {
        contentType = 'application/json';
        responseBody = JSON.stringify(bodyObj);
        resolve({
          statusCode: responseStatus,
          headers: { 'content-type': contentType },
          body: responseBody
        });
        return this;
      }
    };

    processAndRespond(req, res, endpointPath);
  });
}

// Helper to simulate and verify callback requests
async function runTestCase(name, txData, useForgedSignature = false) {
  console.log(`\n-------------------------------------------------------`);
  console.log(`Running Test: ${name}`);
  
  // 1. Build JWT payload representing Co-signer request
  const requestPayload = {
    txId: txData.txId || 'test-tx-123',
    requestId: txData.requestId || 'req-123',
    operation: txData.operation || 'TRANSFER',
    amount: txData.amount || '1.0',
    asset: txData.asset || 'ETH',
    destAddress: txData.hasOwnProperty('destAddress') ? txData.destAddress : '0x5dC69B1Fbb13Bafd09af88a782F0F285772Ad5f8',
    sourceType: 'VAULT',
    destType: 'ONE_TIME_ADDRESS',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 60
  };

  // 2. Sign token (simulate Co-signer signing process)
  const signingKey = useForgedSignature ? callbackPubKey : cosignerPrivKey; 
  let token;
  try {
    token = jwt.sign(requestPayload, signingKey, { algorithm: 'RS256' });
  } catch (err) {
    if (useForgedSignature) {
      const wrongKey = fs.readFileSync(callbackPubKeyPath.replace('public.pem', 'private.pem'), 'utf8');
      token = jwt.sign(requestPayload, wrongKey, { algorithm: 'RS256' });
    } else {
      throw err;
    }
  }

  // 3. Post to callback handler
  try {
    const rawBody = JSON.stringify({ token });
    const response = await mockProcessAndRespond(rawBody, '/v2/tx_sign_request');
    
    console.log(`Response Status: ${response.statusCode}`);
    
    if (response.statusCode === 200) {
      // 4. Verify returned token using callback public key
      const responseToken = response.body;
      const decodedResponse = jwt.verify(responseToken, callbackPubKey, { algorithms: ['RS256'] });
      
      console.log(`Decoded Decision:`);
      console.log(`  - Action:           ${decodedResponse.action}`);
      if (decodedResponse.rejectionReason) {
        console.log(`  - Rejection Reason: ${decodedResponse.rejectionReason}`);
      }
      console.log(`  - Request ID:       ${decodedResponse.requestId}`);
      
      // Basic assertions
      if (txData.expectedAction && decodedResponse.action !== txData.expectedAction) {
        console.error(`  [FAIL] Expected ${txData.expectedAction}, got ${decodedResponse.action}`);
        failures++;
      } else {
        console.log(`  [PASS] Decision matches expected: ${decodedResponse.action}`);
      }
    } else {
      console.log(`Response Body: ${response.body}`);
      if (useForgedSignature && response.statusCode === 401) {
        console.log(`  [PASS] Properly rejected unauthorized signature with 401`);
      } else {
        console.error(`  [FAIL] Unexpected HTTP status: ${response.statusCode}`);
        failures++;
      }
    }
  } catch (error) {
    console.error(`  [ERROR] Execution error:`, error.message);
    failures++;
  }
}

// Run all test cases sequentially
async function runAllTests() {
  console.log('Starting Callback Handler In-Process Verification Tests...');

  // Test Case 1: Transaction under the limit (Approve)
  await runTestCase('1. Under Limit Transaction (2 ETH)', {
    txId: 'tx-001',
    requestId: 'req-001',
    amount: '2.0',
    asset: 'ETH',
    expectedAction: 'APPROVE'
  });

  // Test Case 2: Transaction over the limit (Reject)
  await runTestCase('2. Over Limit Transaction (15 ETH)', {
    txId: 'tx-002',
    requestId: 'req-002',
    amount: '15.0',
    asset: 'ETH',
    expectedAction: 'REJECT'
  });

  // Test Case 3: Other asset exceeding limit number (Reject due to global limit)
  await runTestCase('3. Non-limited Asset (20 BTC) - Exceeds Global Limit', {
    txId: 'tx-003',
    requestId: 'req-003',
    amount: '20.0',
    asset: 'BTC',
    expectedAction: 'REJECT'
  });

  // Test Case 4: Missing destination address (Reject)
  await runTestCase('4. Missing Dest Address Transfer', {
    txId: 'tx-004',
    requestId: 'req-004',
    amount: '1.0',
    asset: 'ETH',
    destAddress: '',
    expectedAction: 'REJECT'
  });

  // Test Case 5: Forged signature test (Unauthorized)
  await runTestCase('5. Forged Signature (Unauthorized Request)', {
    txId: 'tx-005',
    requestId: 'req-005',
    amount: '1.0',
    asset: 'ETH'
  }, true);

  console.log(`\n-------------------------------------------------------`);
  console.log('All tests completed.');
  if (failures > 0) {
    console.error(`\n[FAIL] ${failures} test cases failed.`);
    process.exit(1);
  } else {
    console.log(`\n[PASS] All test cases passed successfully!`);
    process.exit(0);
  }
}

runAllTests();
