# Security Policy for smile4money

Thank you for helping to keep smile4money secure. This document outlines our responsible disclosure process and security guidelines.

## Reporting a Vulnerability

**Please do not open a public GitHub issue to report a security vulnerability.** Public disclosure can expose the community to unnecessary risk before a fix is available.

### How to Report

Send a detailed report to: **security@smile4money.dev** (or contact via [maintainers' contact information](#maintainers)).

Your report should include:

- **Title**: A clear, descriptive title of the vulnerability
- **Description**: Detailed explanation of the vulnerability and its potential impact
- **Affected Components**: Which parts of the system are affected (e.g., Escrow Contract, Oracle, Frontend, Backend)
- **Proof of Concept (PoC)**: Steps to reproduce, code snippet, or demo (if safe to share)
- **Impact Assessment**: 
  - Financial impact (funds at risk, attack scope)
  - User impact (affected users or transactions)
  - Severity level (Critical, High, Medium, Low)
- **Suggested Fix** (optional): Your ideas on how to resolve the issue

### Response Timeline

We aim to respond to security reports within:

- **Initial acknowledgment**: Within 24 hours
- **Initial assessment**: Within 3 business days
- **Status updates**: Every 3–5 business days while working on a fix
- **Resolution or disclosure plan**: Within 15 days

If a vulnerability affects Stellar infrastructure or blockchain integrity, we will coordinate with the [Stellar Security Team](https://stellar.org/security) and follow their disclosure guidelines.

## Disclosure Process

1. **Report received** → We acknowledge receipt and assign a tracking ID
2. **Triage & assessment** → We validate the issue and determine severity
3. **Fix development** → We develop and test a fix (severity-dependent timeline)
4. **Patch release** → We release a security patch and prepare a public advisory
5. **Public disclosure** → We publish details after fixes are deployed and users have had time to upgrade (typically 90 days after patch release)

For **Critical** vulnerabilities affecting live deployments, we may coordinate an accelerated disclosure timeline or request a temporary embargo.

## Security Boundaries

### In Scope

Security vulnerabilities in smile4money include:

- **Smart Contracts** (Escrow, Oracle)
  - Unauthorized fund transfer or theft
  - State machine bypass or invalid transitions
  - Oracle manipulation or spoofing
  - Arithmetic or cryptographic errors
  - Unintended contract pauses or administrative takeovers

- **Backend Services**
  - Authentication & authorization bypass
  - Injection attacks (SQL, command, etc.)
  - Sensitive data exposure or leakage
  - API security flaws
  - Polling/DLQ processing vulnerabilities

- **Frontend Application**
  - Cross-site scripting (XSS)
  - Cross-site request forgery (CSRF)
  - Wallet integration flaws
  - Transaction signing vulnerabilities
  - Sensitive data storage in browser

- **Infrastructure & Deployment**
  - Secrets exposure in code or logs
  - Insecure defaults in deployment scripts
  - Unencrypted communications
  - Access control misconfiguration

### Out of Scope

The following are **not** security vulnerabilities for the purpose of this policy:

- **Social engineering** or phishing attacks targeting users
- **User error** (e.g., sending funds to the wrong address, losing private keys)
- **Third-party service issues** (Lichess, Chess.com, Stellar RPC outages)
- **Theoretical attacks** without a clear reproduction path or practical impact
- **Missing features** or design decisions you disagree with
- **Non-security bugs** (use the [standard issue tracker](https://github.com/obajecollinsmicheal-cmd/smile4money/issues) instead)
- **Denial of service** via network/infrastructure resources (report to your hosting provider)
- **Vulnerabilities in dependencies** that have already been reported upstream

If you are unsure whether something is in scope, please report it anyway — we will assess it and let you know.

## Security Best Practices

### For Users

- **Never share your private keys** or recovery phrases with anyone, including smile4money maintainers
- **Verify contract addresses** before depositing funds (always use official documentation or verified sources)
- **Test on testnet first** before using real funds on mainnet
- **Use hardware wallets** for large amounts
- **Audit the smart contract code** before trusting it with your funds — the source is public on GitHub

### For Developers

- **Report privately** — do not discuss vulnerabilities publicly until a fix is available
- **Follow Conventional Commits** in your security-related PRs (e.g., `fix: prevent double-initialize`)
- **Add tests** for any security issue you fix (this prevents regressions)
- **Review dependencies** regularly for known vulnerabilities
  - Run `cargo audit` and `npm audit` before commits
  - Keep dependency versions up to date
- **Never commit secrets** — use `.env.example` for configuration templates
- **Secure coding practices**:
  - Input validation on all external data
  - Principle of least privilege for contract state access
  - Clear error handling without leaking internal state
  - Use strong types and avoid unsafe code where possible

## Security Checklist for Contributors

Before submitting a PR:

- [ ] **No secrets** in code, `.env` files, or comments
- [ ] **Input validation** for all external data (API responses, user inputs, Oracle submissions)
- [ ] **Error handling** does not expose internal state or sensitive information
- [ ] **Dependencies** are pinned to exact versions (see `CONTRIBUTING.md`)
- [ ] **No unsafe code** unless absolutely necessary (and documented)
- [ ] **Tests cover security cases** (edge cases, boundary conditions, invalid inputs)
- [ ] **Code review** by a maintainer who has verified security aspects

## Known Limitations

- **Oracle trust model**: The Oracle is a centralized component. We are exploring decentralized Oracle solutions (e.g., Stellar's attestation framework) in future versions.
- **Smart contract upgrades**: Escrow and Oracle contracts are immutable once deployed. Breaking changes require new contract deployment.
- **Rate limiting**: The polling backend does not yet implement comprehensive rate limiting; we plan to add this in a future release.

## Deprecations & End-of-Life

- **Testnet contracts**: May be replaced without notice as we develop and test new features.
- **Mainnet contracts**: Will maintain backward compatibility for at least 2 major versions after a deprecation notice.

For detailed security analysis, see [docs/security.md](docs/security.md).

## Maintainers

For security-related inquiries, contact:

- **Primary**: [@obajecollinsmicheal-cmd](https://github.com/obajecollinsmicheal-cmd) (GitHub)
- **Email**: security@smile4money.dev (or use GitHub's security advisory feature)

## References

- [OWASP Responsible Disclosure](https://owasp.org/www-project-responsible-disclosure/)
- [CWE Top 25](https://cwe.mitre.org/top25/)
- [Stellar Security Docs](https://developers.stellar.org/docs/learn/security/)
- [Smart Contract Security Best Practices](https://docs.soroban.stellar.org/learn/security)

## Changelog

| Date | Update |
|------|--------|
| 2025-01-XX | Initial security policy |

---

**Last Updated**: 2025-01-XX  
**Version**: 1.0
