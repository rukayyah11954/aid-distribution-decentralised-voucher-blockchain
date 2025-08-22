;; campaign-registry.clar
;; 
;; Campaign Registry Contract for Aid Voucher Protocol
;; Manages campaign lifecycle, roles, beneficiary allowlists, and caps

;; ===== IMPORTS =====

;; Note: External trait imports will be added when needed for production deployment

;; ===== ERROR CONSTANTS =====

;; Campaign registry errors (1000-1999)
(define-constant ERR-NOT-AUTHORIZED (err u1001))
(define-constant ERR-CAMPAIGN-NOT-FOUND (err u1002))
(define-constant ERR-CAMPAIGN-CLOSED (err u1003))
(define-constant ERR-INVALID-MERKLE-PROOF (err u1004))
(define-constant ERR-BENEFICIARY-CAP-EXCEEDED (err u1005))
(define-constant ERR-CAMPAIGN-BUDGET-EXCEEDED (err u1006))
(define-constant ERR-SYSTEM-PAUSED (err u1007))
(define-constant ERR-CAMPAIGN-PAUSED (err u1008))
(define-constant ERR-INVALID-TIMEFRAME (err u1009))
(define-constant ERR-CAMPAIGN-ALREADY-EXISTS (err u1010))
(define-constant ERR-INVALID-AMOUNT (err u1011))

;; ===== DATA VARIABLES =====

;; Global pause flag - emergency stop for entire system
(define-data-var contract-paused bool false)

;; Campaign counter for unique IDs
(define-data-var campaign-counter uint u0)

;; Contract admin (deployer)
(define-data-var contract-admin principal tx-sender)

;; ===== DATA MAPS =====

;; Core campaign data
(define-map campaigns uint {
  admin: principal,
  name: (string-ascii 64),
  description: (string-utf8 256),
  budget: uint,
  spent: uint,
  allowlist-root: (buff 32),
  start-block: uint,
  end-block: uint,
  redemption-end-block: uint,
  paused: bool,
  per-beneficiary-cap: uint
})

;; Role management per campaign
(define-map campaign-roles {campaign-id: uint, principal: principal} {
  is-issuer: bool,
  is-merchant: bool,
  is-auditor: bool,
  is-oracle: bool
})

;; Track beneficiary usage per campaign
(define-map beneficiary-usage {campaign-id: uint, beneficiary: principal} uint)

;; ===== TRAITS =====

;; Custom authorization trait for external contracts
(define-trait campaign-auth-trait
  (
    (is-authorized (principal uint) (response bool uint))
    (is-campaign-active (uint) (response bool uint))
    (get-campaign-budget (uint) (response uint uint))
    (within-redemption-window (uint) (response bool uint))
  )
)

;; ===== PRIVATE FUNCTIONS =====

;; Merkle proof verification using keccak256
;; @desc Verifies a Merkle proof against a root hash
;; @param leaf: The leaf hash to verify
;; @param proof: List of sibling hashes for proof path
;; @param root: The Merkle root hash to verify against
;; @returns: bool indicating if proof is valid
(define-private (verify-merkle-proof 
  (leaf (buff 32))
  (proof (list 16 (buff 32)))
  (root (buff 32))
) 
  (let 
    (
      (computed-hash (fold merkle-step proof leaf))
    )
    (is-eq computed-hash root)
  )
)

;; Helper function for Merkle proof computation
;; @desc Computes one step of Merkle proof by hashing with sibling
;; @param sibling: The sibling hash in current proof step
;; @param current-hash: The accumulated hash from previous steps
(define-private (merkle-step (sibling (buff 32)) (current-hash (buff 32)))
  ;; Sort hashes to ensure deterministic ordering
  (if (< current-hash sibling)
    (keccak256 (concat current-hash sibling))
    (keccak256 (concat sibling current-hash))
  )
)

;; Create leaf hash for beneficiary
;; @desc Creates a standardized leaf hash for a beneficiary principal
;; @param beneficiary: The principal to create leaf hash for
(define-private (create-beneficiary-leaf (beneficiary principal))
  (keccak256 (unwrap-panic (to-consensus-buff? beneficiary)))
)

;; Calculate current block height for time-based checks
(define-private (current-block) stacks-block-height)

;; ===== READ-ONLY FUNCTIONS =====

;; Check if system is paused
(define-read-only (is-system-paused)
  (var-get contract-paused)
)

;; Get campaign details
(define-read-only (get-campaign (campaign-id uint))
  (map-get? campaigns campaign-id)
)

;; Check if principal has specific role in campaign
(define-read-only (has-issuer-role (campaign-id uint) (who principal))
  (default-to false 
    (get is-issuer 
      (map-get? campaign-roles {campaign-id: campaign-id, principal: who})
    )
  )
)

(define-read-only (has-merchant-role (campaign-id uint) (who principal))
  (default-to false 
    (get is-merchant 
      (map-get? campaign-roles {campaign-id: campaign-id, principal: who})
    )
  )
)

(define-read-only (has-auditor-role (campaign-id uint) (who principal))
  (default-to false 
    (get is-auditor 
      (map-get? campaign-roles {campaign-id: campaign-id, principal: who})
    )
  )
)

;; Check if campaign is currently active
(define-read-only (campaign-open (campaign-id uint))
  (match (map-get? campaigns campaign-id)
    campaign-data 
      (and 
        (not (get paused campaign-data))
        (not (is-system-paused))
        (>= (current-block) (get start-block campaign-data))
        (<= (current-block) (get end-block campaign-data))
      )
    false
  )
)

;; Check if within redemption window
(define-read-only (within-redemption-window (campaign-id uint))
  (match (map-get? campaigns campaign-id)
    campaign-data 
      (and 
        (>= (current-block) (get start-block campaign-data))
        (<= (current-block) (get redemption-end-block campaign-data))
      )
    false
  )
)

;; Get beneficiary usage for campaign
(define-read-only (get-beneficiary-usage (campaign-id uint) (beneficiary principal))
  (default-to u0 
    (map-get? beneficiary-usage {campaign-id: campaign-id, beneficiary: beneficiary})
  )
)

;; ===== PUBLIC FUNCTIONS =====

;; Function stubs - will implement in next phase
(define-public (create-campaign 
  (name (string-ascii 64))
  (description (string-utf8 256))
  (budget uint)
  (allowlist-root (buff 32))
  (start-block uint)
  (end-block uint)
  (redemption-end-block uint)
  (per-beneficiary-cap uint)
)
  (let 
    (
      (campaign-id (+ (var-get campaign-counter) u1))
      (curr-block (current-block))
    )
    ;; System-wide checks
    (asserts! (not (is-system-paused)) ERR-SYSTEM-PAUSED)
    
    ;; Input validation
    (asserts! (> budget u0) ERR-INVALID-AMOUNT)
    (asserts! (> per-beneficiary-cap u0) ERR-INVALID-AMOUNT)
    (asserts! (< start-block end-block) ERR-INVALID-TIMEFRAME)
    (asserts! (<= end-block redemption-end-block) ERR-INVALID-TIMEFRAME)
    (asserts! (>= start-block curr-block) ERR-INVALID-TIMEFRAME)
    
    ;; Update campaign counter
    (var-set campaign-counter campaign-id)
    
    ;; Create campaign record
    (map-set campaigns campaign-id {
      admin: tx-sender,
      name: name,
      description: description,
      budget: budget,
      spent: u0,
      allowlist-root: allowlist-root,
      start-block: start-block,
      end-block: end-block,
      redemption-end-block: redemption-end-block,
      paused: false,
      per-beneficiary-cap: per-beneficiary-cap
    })
    
    ;; Grant admin all roles by default
    (map-set campaign-roles {campaign-id: campaign-id, principal: tx-sender} {
      is-issuer: true,
      is-merchant: false,
      is-auditor: true,
      is-oracle: true
    })
    
    ;; Emit creation event
    (print {
      action: "campaign-created",
      campaign-id: campaign-id,
      admin: tx-sender,
      name: name,
      budget: budget,
      start-block: start-block,
      end-block: end-block
    })
    
    (ok campaign-id)
  )
)

(define-public (add-role 
  (campaign-id uint)
  (principal-to-add principal)
  (is-issuer bool)
  (is-merchant bool)
  (is-auditor bool)
  (is-oracle bool)
)
  (let 
    (
      (campaign-data (unwrap! (map-get? campaigns campaign-id) ERR-CAMPAIGN-NOT-FOUND))
      (caller-roles (map-get? campaign-roles {campaign-id: campaign-id, principal: tx-sender}))
    )
    ;; System-wide checks
    (asserts! (not (is-system-paused)) ERR-SYSTEM-PAUSED)
    
    ;; Authorization: only campaign admin or existing auditor can add roles
    (asserts! 
      (or 
        (is-eq tx-sender (get admin campaign-data))
        (default-to false (get is-auditor caller-roles))
      )
      ERR-NOT-AUTHORIZED
    )
    
    ;; Campaign must be active or not started yet
    (asserts! 
      (or 
        (campaign-open campaign-id)
        (< (current-block) (get start-block campaign-data))
      )
      ERR-CAMPAIGN-CLOSED
    )
    
    ;; Set or update roles
    (map-set campaign-roles {campaign-id: campaign-id, principal: principal-to-add} {
      is-issuer: is-issuer,
      is-merchant: is-merchant,
      is-auditor: is-auditor,
      is-oracle: is-oracle
    })
    
    ;; Emit role assignment event
    (print {
      action: "role-assigned",
      campaign-id: campaign-id,
      principal: principal-to-add,
      roles: {
        is-issuer: is-issuer,
        is-merchant: is-merchant,
        is-auditor: is-auditor,
        is-oracle: is-oracle
      },
      assigned-by: tx-sender
    })
    
    (ok true)
  )
)

(define-public (verify-beneficiary
  (campaign-id uint)
  (beneficiary principal)
  (proof (list 16 (buff 32)))
)
  (let 
    (
      (campaign-data (unwrap! (map-get? campaigns campaign-id) ERR-CAMPAIGN-NOT-FOUND))
      (beneficiary-leaf (create-beneficiary-leaf beneficiary))
      (allowlist-root (get allowlist-root campaign-data))
      (current-usage (get-beneficiary-usage campaign-id beneficiary))
      (per-beneficiary-cap (get per-beneficiary-cap campaign-data))
    )
    ;; System checks
    (asserts! (not (is-system-paused)) ERR-SYSTEM-PAUSED)
    (asserts! (not (get paused campaign-data)) ERR-CAMPAIGN-PAUSED)
    
    ;; Campaign must be in issuance window
    (asserts! (campaign-open campaign-id) ERR-CAMPAIGN-CLOSED)
    
    ;; Verify Merkle proof
    (asserts! 
      (verify-merkle-proof beneficiary-leaf proof allowlist-root)
      ERR-INVALID-MERKLE-PROOF
    )
    
    ;; Check beneficiary hasn't exceeded their cap
    (asserts! (< current-usage per-beneficiary-cap) ERR-BENEFICIARY-CAP-EXCEEDED)
    
    ;; Emit verification event
    (print {
      action: "beneficiary-verified",
      campaign-id: campaign-id,
      beneficiary: beneficiary,
      current-usage: current-usage,
      cap: per-beneficiary-cap
    })
    
    (ok true)
  )
)

;; Emergency functions
(define-public (pause-system)
  ;; Only contract admin can pause system
  (if (is-eq tx-sender (var-get contract-admin))
    (begin
      (var-set contract-paused true)
      (ok true)
    )
    ERR-NOT-AUTHORIZED
  )
)

(define-public (unpause-system)
  ;; Only contract admin can unpause system
  (if (is-eq tx-sender (var-get contract-admin))
    (begin
      (var-set contract-paused false)
      (ok true)
    )
    ERR-NOT-AUTHORIZED
  )
)

;; Pause/unpause specific campaign
(define-public (pause-campaign (campaign-id uint))
  (let 
    (
      (campaign-data (unwrap! (map-get? campaigns campaign-id) ERR-CAMPAIGN-NOT-FOUND))
    )
    ;; Only campaign admin can pause
    (asserts! (is-eq tx-sender (get admin campaign-data)) ERR-NOT-AUTHORIZED)
    
    ;; Update campaign status
    (map-set campaigns campaign-id 
      (merge campaign-data {paused: true})
    )
    
    ;; Emit event
    (print {
      action: "campaign-paused",
      campaign-id: campaign-id,
      admin: tx-sender
    })
    
    (ok true)
  )
)

(define-public (unpause-campaign (campaign-id uint))
  (let 
    (
      (campaign-data (unwrap! (map-get? campaigns campaign-id) ERR-CAMPAIGN-NOT-FOUND))
    )
    ;; Only campaign admin can unpause
    (asserts! (is-eq tx-sender (get admin campaign-data)) ERR-NOT-AUTHORIZED)
    
    ;; Update campaign status
    (map-set campaigns campaign-id 
      (merge campaign-data {paused: false})
    )
    
    ;; Emit event
    (print {
      action: "campaign-unpaused",
      campaign-id: campaign-id,
      admin: tx-sender
    })
    
    (ok true)
  )
)

;; Record voucher issuance (called by voucher contract)
(define-public (record-voucher-issuance 
  (campaign-id uint)
  (beneficiary principal)
  (amount uint)
)
  (let 
    (
      (campaign-data (unwrap! (map-get? campaigns campaign-id) ERR-CAMPAIGN-NOT-FOUND))
      (caller-roles (default-to 
        {is-issuer: false, is-merchant: false, is-auditor: false, is-oracle: false}
        (map-get? campaign-roles {campaign-id: campaign-id, principal: tx-sender})
      ))
      (current-spent (get spent campaign-data))
      (current-usage (get-beneficiary-usage campaign-id beneficiary))
      (new-spent (+ current-spent amount))
      (new-usage (+ current-usage amount))
    )
    ;; System and campaign status checks
    (asserts! (not (is-system-paused)) ERR-SYSTEM-PAUSED)
    (asserts! (not (get paused campaign-data)) ERR-CAMPAIGN-PAUSED)
    
    ;; Authorization check - caller must have issuer role
    (asserts! (get is-issuer caller-roles) ERR-NOT-AUTHORIZED)
    
    ;; Campaign must be in active window (for issuance)
    (asserts! (campaign-open campaign-id) ERR-CAMPAIGN-CLOSED)
    
    ;; Validate budget
    (asserts! (<= new-spent (get budget campaign-data)) ERR-CAMPAIGN-BUDGET-EXCEEDED)
    
    ;; Validate beneficiary cap
    (asserts! (<= new-usage (get per-beneficiary-cap campaign-data)) ERR-BENEFICIARY-CAP-EXCEEDED)
    
    ;; Update campaign spent amount
    (map-set campaigns campaign-id 
      (merge campaign-data {spent: new-spent})
    )
    
    ;; Update beneficiary usage
    (map-set beneficiary-usage {campaign-id: campaign-id, beneficiary: beneficiary} new-usage)
    
    ;; Emit event
    (print {
      action: "voucher-issued",
      campaign-id: campaign-id,
      beneficiary: beneficiary,
      amount: amount,
      total-spent: new-spent,
      beneficiary-usage: new-usage
    })
    
    (ok true)
  )
)