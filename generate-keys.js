const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEYS_DIR = path.join(__dirname, 'keys');

// Create keys directory if it doesn't exist
if (!fs.existsSync(KEYS_DIR)) {
  fs.mkdirSync(KEYS_DIR);
  console.log(`Created keys directory: ${KEYS_DIR}`);
}

function generateRSAKeyPair(prefix) {
  console.log(`Generating 2048-bit RSA key pair for: ${prefix}...`);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem'
    },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem'
    }
  });

  const privatePath = path.join(KEYS_DIR, `${prefix}_private.pem`);
  const publicPath = path.join(KEYS_DIR, `${prefix}_public.pem`);

  fs.writeFileSync(privatePath, privateKey);
  fs.writeFileSync(publicPath, publicKey);

  console.log(`Saved:`);
  console.log(`  - Private Key: ${privatePath}`);
  console.log(`  - Public Key:  ${publicPath}`);
}

// Generate pairs
generateRSAKeyPair('cosigner');
generateRSAKeyPair('callback');

console.log('\nKey generation complete! These keys are for local testing only.');
console.log('Ensure paths in your .env file point to these generated keys.');
