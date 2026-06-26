require('dotenv').config();
const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = process.env.PORT || 3000;

// Paths to keys
const cosignerPrivKeyPath = path.resolve('./keys/cosigner_private.pem');
const callbackPubKeyPath = path.resolve('./keys/callback_public.pem');

let cosignerPrivKey;
let callbackPubKey;

try {
  cosignerPrivKey = fs.readFileSync(cosignerPrivKeyPath, 'utf8');
  callbackPubKey = fs.readFileSync(callbackPubKeyPath, 'utf8');
} catch (error) {
  console.error('[ERROR] Could not load keys for the test runner.');
  console.error('Please run the key generator first: npm run generate-keys');
  process.exit(1);
}

// Helper function to send POST requests using Node's native http module
function postRequest(urlPath, data) {
  return new Promise((resolve, reject) => {
    const payloadString = JSON.stringify(data);
    
    const options = {
      hostname: 'localhost',
      port: PORT,
      path: urlPath,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payloadString)
      }
    };

    const req = http.request(options, (res) => {
      let responseBody = '';
      
      res.on('data', (chunk) => {
        responseBody += chunk;
      });

      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: responseBody
        });
      });
    });

    req.on('error', (err) => {
      reject(err);
    });

    req.write(payloadString);
    req.end();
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
  // If useForgedSignature is true, sign with the WRONG private key to simulate an attack
  const signingKey = useForgedSignature ? callbackPubKey : cosignerPrivKey; 
  let token;
  try {
    token = jwt.sign(requestPayload, signingKey, { algorithm: 'RS256' });
  } catch (err) {
    if (useForgedSignature) {
      // Trying to sign with a public key is not possible, we will use callback private key as forge key
      const wrongKey = fs.readFileSync(callbackPubKeyPath.replace('public.pem', 'private.pem'), 'utf8');
      token = jwt.sign(requestPayload, wrongKey, { algorithm: 'RS256' });
    } else {
      throw err;
    }
  }

  // 3. Post to callback handler
  try {
    const response = await postRequest('/v2/tx_sign_request', { token });
    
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
      } else {
        console.log(`  [PASS] Decision matches expected: ${decodedResponse.action}`);
      }
    } else {
      console.log(`Response Body: ${response.body}`);
      if (useForgedSignature && response.statusCode === 401) {
        console.log(`  [PASS] Properly rejected unauthorized signature with 401`);
      } else {
        console.error(`  [FAIL] Unexpected HTTP status: ${response.statusCode}`);
      }
    }
  } catch (error) {
    console.error(`  [ERROR] Connection or execution error:`, error.message);
  }
}

// Run all test cases sequentially
async function runAllTests() {
  console.log('Starting Callback Handler E2E Verification Tests...');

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

  // Test Case 3: Other asset exceeding limit number (Reject)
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
}

runAllTests();
