/**
 * Application Security & Compliance Gate Linters (OWASP / CWE)
 * Packaged within dlc-security extension
 */

function shouldSkipFile(filename = '', codeLine = '') {
  if (!codeLine || /^\s*(?:\/\/|\*|#|\/\*|\*\/)/.test(codeLine)) return true;
  // Docs mention npm scripts like "eval:harness" / "A/B eval (...)" which must not trip SEC-EXEC.
  if (/\.(?:md|txt|rst)$/i.test(String(filename || ''))) return true;
  if (/(?:^|[\\/])(?:test|tests|fixtures)[\\/]|-checks\.mjs$|-test\.mjs$/i.test(String(filename || ''))) {
    return true;
  }
  return false;
}

/**
 * SEC-UNSAFE-DESER: Detects unsafe polymorphic deserialization primitives (CWE-502)
 */
export function checkUnsafeDeserialization(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (
    /\b(?:BinaryFormatter|SoapFormatter|NetDataContractSerializer)\b/.test(codeLine) ||
    /\bTypeNameHandling\.(?:All|Auto|Objects)\b/.test(codeLine) ||
    /\bpickle\.loads?\s*\(/.test(codeLine) ||
    /\byaml\.load\s*\((?![^)]*(?:SafeLoader|Loader\s*=\s*yaml\.SafeLoader))/.test(codeLine)
  ) {
    return {
      severity: 'P0',
      category: 'DOMAIN_SECURITY',
      file: filename,
      line: lineIndex,
      rule: 'Unsafe Deserialization (SEC-UNSAFE-DESER / CWE-502)',
      message: 'Unsafe polymorphic deserialization primitive detected.',
      suggestion: 'Use System.Text.Json / JSON with strict DTO schemas, TypeNameHandling.None, or yaml.safe_load().'
    };
  }
  return null;
}

/**
 * SEC-TLS-BYPASS: Detects disabled TLS certificate verification (CWE-295)
 */
export function checkTlsBypass(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (
    /ServerCertificate(?:Custom)?ValidationCallback\s*=\s*[^;\n]*=>\s*true\b/.test(codeLine) ||
    /NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0['"]?/.test(codeLine) ||
    /\brejectUnauthorized\s*:\s*false\b/.test(codeLine) ||
    /\bverify\s*=\s*False\b/.test(codeLine)
  ) {
    return {
      severity: 'P0',
      category: 'DOMAIN_SECURITY',
      file: filename,
      line: lineIndex,
      rule: 'TLS Verification Bypass (SEC-TLS-BYPASS / CWE-295)',
      message: 'TLS certificate verification disabled, exposing traffic to MITM attacks.',
      suggestion: 'Keep certificate verification enabled and configure explicit trusted CA certificates in test/internal environments.'
    };
  }
  return null;
}

/**
 * SEC-WEAK-CRYPTO: Detects broken/legacy cryptographic algorithms (CWE-327)
 */
export function checkWeakCrypto(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (
    /\b(?:MD5|SHA1|DES|TripleDES)\.Create\s*\(/.test(codeLine) ||
    /\bnew\s+(?:MD5CryptoServiceProvider|SHA1Managed|SHA1CryptoServiceProvider)\b/.test(codeLine) ||
    /createHash\(\s*['"](?:md5|sha1)['"]\s*\)/i.test(codeLine) ||
    /\bhashlib\.(?:md5|sha1)\s*\(/.test(codeLine)
  ) {
    return {
      severity: 'P1',
      category: 'DOMAIN_SECURITY',
      file: filename,
      line: lineIndex,
      rule: 'Weak Cryptographic Primitive (SEC-WEAK-CRYPTO / CWE-327)',
      message: 'Broken or legacy cryptographic primitive (MD5/SHA1/DES/3DES) detected.',
      suggestion: 'Upgrade to SHA-256/SHA-512 for digests, AES-256-GCM for encryption, or Argon2id/PBKDF2 for passwords.'
    };
  }
  return null;
}

/**
 * SEC-EXEC-INJECTION: Detects dynamic code execution and shell-interpolated commands (CWE-78/95)
 */
export function checkDynamicExec(codeLine, filename = 'unknown', lineIndex = 1) {
  if (shouldSkipFile(filename, codeLine)) return null;
  if (
    /\beval\s*\(/.test(codeLine) ||
    /\bnew\s+Function\s*\(/.test(codeLine) ||
    /\b(?:exec|execSync)\s*\(\s*`[^`]*\$\{/.test(codeLine) ||
    /\bsubprocess\.[a-zA-Z_]+\([^)]*\bshell\s*=\s*True\b/.test(codeLine)
  ) {
    return {
      severity: 'P0',
      category: 'DOMAIN_SECURITY',
      file: filename,
      line: lineIndex,
      rule: 'Dynamic Code / Shell Command Injection (SEC-EXEC-INJECTION / CWE-78)',
      message: 'Unsafe dynamic code evaluation or shell-interpolated command execution detected.',
      suggestion: 'Use parameterized argument arrays with execFileSync/spawnSync or subprocess(..., shell=False) without eval().'
    };
  }
  return null;
}
