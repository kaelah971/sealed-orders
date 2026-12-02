// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.28;

/// QoreChain's PQC precompile (active on testnet only).
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external view returns (bool);
}

/// An append-only record of executed Sealed Orders, written from the treasury's
/// EVM account through the agent's authenticator.
///
/// Two independent conditions must hold for an entry:
///   1. msg.sender is the treasury's EVM address (the only account whose
///      authenticator can execute this call), and
///   2. the call carries an ML-DSA-87 signature by the agent's key over the
///      order hash, checked by QoreChain's pqcVerify precompile on chain.
///
/// The owner's authorisation is proven off chain by the 10-step pipeline; this
/// ledger is the public, tamper-evident receipt that survives the agent's disk.
contract SealedOrderLedger {
    address public constant PQC_VERIFY = 0x0000000000000000000000000000000000000a01;

    address public immutable treasury;
    bytes public agentPqKey;
    uint256 public count;

    struct Entry {
        bytes32 orderHash;
        address payee;
        uint256 amount;
        uint64 at;
        /// keccak256 of the ML-DSA-87 signature that was accepted, so the entry can
        /// be re-verified later against a claimed signature without storing 4.6 KB.
        bytes32 sigHash;
    }

    mapping(bytes32 => bool) public recorded;
    Entry[] private entries;

    event OrderRecorded(bytes32 indexed orderHash, address indexed payee, uint256 amount, uint256 index, bytes32 sigHash);

    constructor(address treasury_, bytes memory agentPqKey_) {
        require(treasury_ != address(0), "treasury required");
        require(agentPqKey_.length == 2592, "ML-DSA-87 key must be 2592 bytes");
        treasury = treasury_;
        agentPqKey = agentPqKey_;
    }

    function record(bytes32 orderHash, address payee, uint256 amount, bytes calldata signature) external {
        require(msg.sender == treasury, "only the treasury account");
        require(!recorded[orderHash], "order already recorded");
        require(signature.length == 4627, "ML-DSA-87 signature must be 4627 bytes");
        require(
            IQorePQC(PQC_VERIFY).pqcVerify(agentPqKey, signature, abi.encodePacked(orderHash)),
            "agent post-quantum signature did not verify"
        );

        bytes32 sigHash = keccak256(signature);
        recorded[orderHash] = true;
        entries.push(Entry({orderHash: orderHash, payee: payee, amount: amount, at: uint64(block.timestamp), sigHash: sigHash}));
        count += 1;
        emit OrderRecorded(orderHash, payee, amount, entries.length - 1, sigHash);
    }

    function entryAt(uint256 i) external view returns (Entry memory) {
        return entries[i];
    }

    function entryCount() external view returns (uint256) {
        return entries.length;
    }
}
