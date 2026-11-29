# OpacusPay & Bounded Escrow — Standalone Integration Package

Bu paket, **OpacusPay (`HTTP 402 / x402`)**, **Akıllı Kontrat Emanet / Escrow (`ERC-7753`, `OpacusEscrowV12`, `Soroban`)**, **Gasless Relayer Facilitator**, **Streaming Mikro Ödemeler** ve **Görev Kanıt Doğrulama (Escrow Orchestrator & Verifier)** modüllerini **başka herhangi bir projeye doğrudan entegre edebilmeniz** için tek bir bağımsız pakette toplar.

---

## 📦 Klasör Yapısı (Directory Structure)

```text
opacuspay/
├── package.json                        # Bağımsız NPM paketi (@opacus/opacuspay-escrow)
├── tsconfig.json                       # TypeScript derleme ayarları
├── .env.example                        # Örnek ortam değişkenleri (RPC, Kontrat adresleri)
├── contracts/                          # Akıllı Kontratlar (EVM + Stellar Soroban + Rust)
│   ├── evm/
│   │   ├── OpacusEscrow.sol            # Temel EVM/0G/Base USDC & Native Escrow kontratı
│   │   ├── OpacusEscrowV12.sol         # Gelişmiş V12 Escrow (Dispute, Bisection, Batch, Slash)
│   │   ├── OpacusEscrowV9_flattened.sol# Tek dosya doğrulama/deploy için Flattened V9
│   │   ├── ActionExecutor.sol          # Kancalı (Hook) işlem yürütücü
│   │   └── libraries/                  # EscrowLib, SettlementLib, BisectionLib, CryptoLib
│   ├── soroban-escrow/                 # Stellar Soroban (Rust) Escrow kontratı
│   └── kinetic-lock/                   # Rust Kinetic Bütçe Kilidi kontratı
├── src/                                # TypeScript / Node.js Entegrasyon SDK'sı
│   ├── index.ts                        # Tek noktadan tüm modülleri dışa aktaran ana giriş
│   ├── escrow/
│   │   ├── ERC7753EscrowClient.ts      # İki taraflı zincir üstü Escrow (Create/Release/Refund/Dispute)
│   │   ├── api-client.ts               # OpacusEscrowClient (REST & V3 Session/Proof API)
│   │   └── orchestrator.ts             # EscrowOrchestrator V3.1 (HMAC-SHA256 Kanıt & Görev Yönetimi)
│   ├── payment/
│   │   ├── x402.ts                     # HTTP 402 (x402) İstemci ve Express Middleware
│   │   ├── auto-payment-client.ts      # Otomatik API/Ajan Ödeme İstemcisi (Çağrı/Byte/Saniye bazlı)
│   │   ├── facilitator.ts              # Gasless (Gazsız) Ödeme ve Relayer Facilitator
│   │   ├── h3-dac-v2.ts                # Datagram bazlı Akış (Streaming) & ZK Toplu Takas
│   │   └── payment-channels.ts         # Replay korumalı Ödeme Kanalları (PaymentManager)
│   ├── services/
│   │   ├── api-payment.service.ts      # Backend API ödeme doğrulama servisi
│   │   ├── gas-station.service.ts      # Gasless işlem sponsorluk (Paymaster/Relayer) servisi
│   │   └── ledger.service.ts           # İç bakiye ve muhasebe defteri servisi
│   └── bridge/                         # Cross-chain köprü niyet (Intent) modülleri
├── services/
│   └── escrow-verifier/                # Bağımsız Node.js Escrow Doğrulama, Atomic Guard & Oracle Servisi
└── ui-demos/                           # Hazır HTML/JS OpacusPay & Escrow arayüz örnekleri
```

---

## 🚀 Başka Bir Projeye Hızlı Entegrasyon (Quick Start)

### 1. Kurulum
Bu klasörü projenizin içine (`./packages/opacuspay` veya `./opacuspay`) kopyalayın ve bağımlılıkları yükleyin:

```bash
cd opacuspay
npm install
npm run build
```

---

### 2. Zincir Üstü İki Taraflı Escrow Kullanımı (`ERC7753EscrowClient`)
Herhangi bir EVM ağında (Base, Ethereum, 0G, Arbitrum, Celo, Polygon) parayı kilitlemek, iş kanıtıyla (`proofHash`) serbest bırakmak veya iade/itiraz başlatmak için:

```typescript
import { ethers } from 'ethers';
import { EscrowClient } from './opacuspay/src';

const provider = new ethers.JsonRpcProvider(process.env.RPC_URL);
const signer = new ethers.Wallet(process.env.PRIVATE_KEY!, provider);

const escrow = new EscrowClient('0xA104758F06549c2691A94c9AF0B0473463F502C2', signer);

// 1. Ödemeyi emanete (escrow) kilitle
const escrowId = await escrow.create({
  payee: '0xServiceProviderAddress',
  token: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', // USDC veya ZeroAddress (Native ETH/A0GI)
  grossAmount: ethers.parseUnits('25.0', 6),
  arbitrator: '0xArbitratorAddress'
});

// 2. İş tamamlandığında teslimat kanıtıyla (proofHash) ödemeyi serbest bırak
const proofHash = ethers.keccak256(ethers.toUtf8Bytes('task-output-verified-payload'));
await escrow.release(escrowId, proofHash);

// Veya iş iptal olursa iade al / anlaşmazlık aç:
// await escrow.refund(escrowId);
// await escrow.dispute(escrowId);
```

---

### 3. API'nize `HTTP 402 (x402)` Otomatik USDC Ödeme Koruması Eklemek (Express / Node.js)
Kendi yazdığınız bir API'yi veya yapay zeka servisini **OpacusPay x402** ile ücretli hale getirmek için tek satır middleware:

```typescript
import express from 'express';
import { OpacusPaymentManager } from './opacuspay/src';

const app = express();
const paymentManager = new OpacusPaymentManager(chainClient, securityManager, process.env.USDC_CONTRACT_ADDRESS);

// Sadece ödeme kanıtı (X-Payment-Hash) doğrulanmış isteklere izin verir, aksi halde HTTP 402 döner
app.post('/api/ai-task', paymentManager.createMiddleware(), (req, res) => {
  res.json({
    ok: true,
    paidTx: (req as any).paymentReceipt.txHash,
    result: 'Task completed!'
  });
});
```

---

### 4. İstemci / Ajan Tarafında Otomatik Ödeme (`AutoPaymentClient`)
Bir API'yi çağırırken veya başka bir ajana görev verirken bütçeyi otomatik kilitleyip yanıt gelince serbest bırakmak için:

```typescript
import { AutoPaymentClient } from './opacuspay/src';

const payClient = new AutoPaymentClient({
  provider,
  signer,
  escrowAddress: process.env.OPACUS_ESCROW_ADDRESS!,
  usdcAddress: process.env.USDC_CONTRACT_ADDRESS!,
  autoApprove: true,
  maxAutoPayment: '50.0' // Maksimum otomatik onay limiti (USDC)
});

// Servis fiyatlandırmasını kaydet
await payClient.registerService({
  endpoint: 'https://api.example.com/v1/infer',
  costPerCall: '0.05', // Çağrı başı 0.05 USDC
  payee: '0xProviderWallet'
});

// Otomatik escrow kilitleme + x402 başlığı ekleme + başarılı yanıtta otomatik ödeme serbest bırakma:
const response = await payClient.callAPI('https://api.example.com/v1/infer', {
  method: 'POST',
  body: JSON.stringify({ prompt: 'Analyze market liquidity' })
});
```

---

### 5. Çoklu Ajan Görev & Kanıt Orkestrasyonu (`EscrowOrchestrator`)
Ajanların çalıştırdığı her aracın (`tool_id`) girdi/çıktı özetlerini **HMAC-SHA256** ile imzalayıp kriptografik `ExecutionReceipt` üretmek için:

```typescript
import { EscrowOrchestrator } from './opacuspay/src';

const orchestrator = new EscrowOrchestrator();
const escrowId = await orchestrator.lockPayment('task_101', '10000000'); // 10 USDC

orchestrator.startSession(escrowId, 'sess_1', 'task_101', 'nonce_1', 'did:opacus:h3:8928308280fffff', process.env.AGENT_PRIVATE_KEY!);

orchestrator.addToolExecution('sess_1', 'web_search', 'opacus', { q: 'eth' }, { price: 3200 }, 120, 'SUCCESS');

const receipt = orchestrator.generateExecutionReceipt('sess_1', { finalAnswer: 'Done' });
await orchestrator.settlePayment(escrowId, receipt.executionHash);
```
