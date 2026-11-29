import "@nomicfoundation/hardhat-ethers";
import "@nomicfoundation/hardhat-chai-matchers";
import "@nomicfoundation/hardhat-verify";
import dotenv from "dotenv";
dotenv.config({ path: "../.env.mainnet" });
dotenv.config({ path: "../.env.relayers" });

/** @type import('hardhat/config').HardhatUserConfig */
export default {
  solidity: {
    version: "0.8.24",
    settings: {
      evmVersion: "cancun",
      viaIR: true,
      optimizer: {
        enabled: true,
        runs: 1
      }
    }
  },
  networks: {
    hardhat: {
      chainId: 1337
    },
    base: {
      url: process.env.BASE_RPC_URL || "https://mainnet.base.org",
      accounts: process.env.OPACUS_SPONSOR_PRIVATE_KEY ? [process.env.OPACUS_SPONSOR_PRIVATE_KEY] : []
    },
    zeroG: {
      url: "https://evmrpc.0g.ai",
      chainId: 16661,
      accounts: process.env.OG_PRIVATE_KEY ? [process.env.OG_PRIVATE_KEY] : []
    }
  },
  etherscan: {
    apiKey: {
      zeroG: "abc"
    },
    customChains: [
      {
        network: "zeroG",
        chainId: 16661,
        urls: {
          apiURL: "https://chainscan.0g.ai/open/api",
          browserURL: "https://chainscan.0g.ai"
        }
      }
    ]
  },
  paths: {
    sources: "./src",
    tests: "./test",
    cache: "./cache",
    artifacts: "./artifacts"
  }
};
