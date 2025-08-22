# Aid Distribution Decentralised Voucher Blockchain

## Overview

A blockchain-based solution for transparent and secure aid distribution using digital vouchers. Aid vouchers are issued as on-chain tokens redeemable by beneficiaries, leveraging the Stacks blockchain to provide transparent issuance, transfer rules, and spend-controls to prevent duplication and leakage.

## Features

- **Digital Aid Vouchers**: On-chain tokens for aid distribution
- **Transparent Issuance**: Full visibility of voucher creation and distribution
- **Transfer Controls**: Smart contract-based rules for voucher transfers
- **Fraud Prevention**: Built-in spend controls to prevent duplication and leakage
- **Beneficiary Management**: Secure redemption system for aid recipients

## Technology Stack

- **Blockchain**: Stacks
- **Smart Contracts**: Clarity
- **Testing**: Vitest with Clarinet SDK
- **Development**: TypeScript

## Prerequisites

- Node.js (v14 or higher)
- npm
- [Clarinet](https://www.hiro.so/clarinet) for smart contract development

## Installation

1. Clone the repository:
```bash
git clone <repository-url>
cd aid-distribution-decentralised-voucher-blockchain
```

2. Install dependencies:
```bash
npm install
```

## Project Structure

```
aid-distribution-decentralised-voucher-blockchain/
├── contracts/          # Clarity smart contracts
├── tests/             # Test files
├── settings/          # Configuration files
├── package.json       # Node.js dependencies
├── Clarinet.toml      # Clarinet configuration
├── tsconfig.json      # TypeScript configuration
└── vitest.config.js   # Test runner configuration
```

## Running Tests

Run all tests:
```bash
npm test
```

Run tests with coverage:
```bash
npm run test:report
```

Watch mode for development:
```bash
npm run test:watch
```

## Development

1. Write smart contracts in the `contracts/` directory
2. Configure contracts in `Clarinet.toml`
3. Create test files in the `tests/` directory
4. Use Clarinet CLI for deployment and interaction

## License

ISC

## Contributing

Contributions are welcome! Please submit pull requests or open issues for any improvements.
