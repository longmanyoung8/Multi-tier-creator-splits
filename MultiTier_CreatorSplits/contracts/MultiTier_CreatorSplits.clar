;; Multi-Tier Creator Splits Contract
;; Manages revenue splits among multiple creators with different roles and percentages

;; Constants
(define-constant contract-owner tx-sender)
(define-constant err-owner-only (err u100))
(define-constant err-not-found (err u101))
(define-constant err-unauthorized (err u102))
(define-constant err-already-exists (err u103))
(define-constant err-invalid-state (err u104))
(define-constant err-insufficient-funds (err u105))
(define-constant err-invalid-percentage (err u106))
(define-constant err-total-not-100 (err u107))
(define-constant err-max-contributors (err u108))
(define-constant err-already-claimed (err u109))
(define-constant err-no-balance (err u110))

;; Data Variables
(define-data-var work-nonce uint u0)
(define-data-var sale-nonce uint u0)
(define-data-var max-contributors uint u20)

;; Creative Works
(define-map creative-works
  { work-id: uint }
  {
    title: (string-ascii 200),
    description: (string-ascii 500),
    work-type: (string-ascii 50), ;; music, video, artwork, code, etc.
    primary-creator: principal,
    total-contributors: uint,
    is-active: bool,
    total-revenue: uint,
    total-sales: uint,
    created-at: uint
  }
)

;; Contributor roles and splits
(define-map contributors
  { work-id: uint, contributor-id: uint }
  {
    address: principal,
    role: (string-ascii 50), ;; artist, producer, collaborator, engineer, etc.
    split-percentage: uint, ;; basis points (10000 = 100%)
    contribution-type: (string-ascii 100),
    is-active: bool,
    total-earned: uint,
    pending-balance: uint
  }
)

;; Track contributor count per work
(define-map work-contributor-count
  { work-id: uint }
  { count: uint }
)

;; Sales/Revenue records
(define-map sales
  { sale-id: uint }
  {
    work-id: uint,
    buyer: principal,
    amount: uint,
    sale-type: (string-ascii 50), ;; purchase, license, stream, etc.
    is-distributed: bool,
    distributed-at: uint,
    created-at: uint
  }
)

;; Distribution records for transparency
(define-map distributions
  { sale-id: uint, contributor-id: uint }
  {
    contributor: principal,
    amount: uint,
    is-claimed: bool,
    claimed-at: uint
  }
)

;; Lookup contributor ID by address
(define-map contributor-lookup
  { work-id: uint, address: principal }
  { contributor-id: uint }
)

;; Private Functions
(define-private (calculate-split (total-amount uint) (split-percentage uint))
  (/ (* total-amount split-percentage) u10000)
)

;; Create Creative Work
(define-public (create-work
    (title (string-ascii 200))
    (description (string-ascii 500))
    (work-type (string-ascii 50))
  )
  (let
    (
      (new-id (+ (var-get work-nonce) u1))
      (current-time (unwrap-panic (get-stacks-block-info? time u0)))
    )
    (map-set creative-works
      { work-id: new-id }
      {
        title: title,
        description: description,
        work-type: work-type,
        primary-creator: tx-sender,
        total-contributors: u0,
        is-active: true,
        total-revenue: u0,
        total-sales: u0,
        created-at: current-time
      }
    )
    
    (map-set work-contributor-count
      { work-id: new-id }
      { count: u0 }
    )
    
    (var-set work-nonce new-id)
    (ok new-id)
  )
)

;; Add Contributor
(define-public (add-contributor
    (work-id uint)
    (contributor-address principal)
    (role (string-ascii 50))
    (split-percentage uint)
    (contribution-type (string-ascii 100))
  )
  (let
    (
      (work (unwrap! (map-get? creative-works { work-id: work-id }) err-not-found))
      (count-data (unwrap! (map-get? work-contributor-count { work-id: work-id }) err-not-found))
      (current-count (get count count-data))
      (new-contributor-id (+ current-count u1))
    )
    (asserts! (is-eq tx-sender (get primary-creator work)) err-unauthorized)
    (asserts! (< current-count (var-get max-contributors)) err-max-contributors)
    (asserts! (and (> split-percentage u0) (<= split-percentage u10000)) err-invalid-percentage)
    
    ;; Check if contributor already exists
    (asserts! 
      (is-none (map-get? contributor-lookup { work-id: work-id, address: contributor-address }))
      err-already-exists
    )
    
    (map-set contributors
      { work-id: work-id, contributor-id: new-contributor-id }
      {
        address: contributor-address,
        role: role,
        split-percentage: split-percentage,
        contribution-type: contribution-type,
        is-active: true,
        total-earned: u0,
        pending-balance: u0
      }
    )
    
    (map-set contributor-lookup
      { work-id: work-id, address: contributor-address }
      { contributor-id: new-contributor-id }
    )
    
    (map-set work-contributor-count
      { work-id: work-id }
      { count: new-contributor-id }
    )
    
    (map-set creative-works
      { work-id: work-id }
      (merge work { total-contributors: new-contributor-id })
    )
    
    (ok new-contributor-id)
  )
)

;; Update Contributor Split (must be approved by primary creator)
(define-public (update-contributor-split
    (work-id uint)
    (contributor-id uint)
    (new-split-percentage uint)
  )
  (let
    (
      (work (unwrap! (map-get? creative-works { work-id: work-id }) err-not-found))
      (contributor (unwrap! (map-get? contributors { work-id: work-id, contributor-id: contributor-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get primary-creator work)) err-unauthorized)
    (asserts! (and (> new-split-percentage u0) (<= new-split-percentage u10000)) err-invalid-percentage)
    
    (map-set contributors
      { work-id: work-id, contributor-id: contributor-id }
      (merge contributor { split-percentage: new-split-percentage })
    )
    (ok true)
  )
)

;; Record Sale/Revenue
(define-public (record-sale
    (work-id uint)
    (amount uint)
    (sale-type (string-ascii 50))
  )
  (let
    (
      (work (unwrap! (map-get? creative-works { work-id: work-id }) err-not-found))
      (new-sale-id (+ (var-get sale-nonce) u1))
      (current-time (unwrap-panic (get-stacks-block-info? time u0)))
    )
    (asserts! (get is-active work) err-invalid-state)
    (asserts! (> amount u0) err-insufficient-funds)
    
    ;; Transfer payment to contract
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    
    (map-set sales
      { sale-id: new-sale-id }
      {
        work-id: work-id,
        buyer: tx-sender,
        amount: amount,
        sale-type: sale-type,
        is-distributed: false,
        distributed-at: u0,
        created-at: current-time
      }
    )
    
    (map-set creative-works
      { work-id: work-id }
      (merge work {
        total-revenue: (+ (get total-revenue work) amount),
        total-sales: (+ (get total-sales work) u1)
      })
    )
    
    (var-set sale-nonce new-sale-id)
    (ok new-sale-id)
  )
)

;; Distribute Revenue to a Single Contributor
(define-public (distribute-to-contributor
    (sale-id uint)
    (contributor-id uint)
  )
  (let
    (
      (sale (unwrap! (map-get? sales { sale-id: sale-id }) err-not-found))
      (work-id (get work-id sale))
      (work (unwrap! (map-get? creative-works { work-id: work-id }) err-not-found))
      (contributor (unwrap! (map-get? contributors { work-id: work-id, contributor-id: contributor-id }) err-not-found))
      (existing-dist (map-get? distributions { sale-id: sale-id, contributor-id: contributor-id }))
    )
    (asserts! (is-eq tx-sender (get primary-creator work)) err-unauthorized)
    (asserts! (is-none existing-dist) err-already-claimed)
    
    (let
      (
        (split-amount (calculate-split (get amount sale) (get split-percentage contributor)))
      )
      (map-set distributions
        { sale-id: sale-id, contributor-id: contributor-id }
        {
          contributor: (get address contributor),
          amount: split-amount,
          is-claimed: false,
          claimed-at: u0
        }
      )
      
      (map-set contributors
        { work-id: work-id, contributor-id: contributor-id }
        (merge contributor {
          pending-balance: (+ (get pending-balance contributor) split-amount)
        })
      )
      
      (ok split-amount)
    )
  )
)

;; Mark sale as fully distributed
(define-public (mark-sale-distributed (sale-id uint))
  (let
    (
      (sale (unwrap! (map-get? sales { sale-id: sale-id }) err-not-found))
      (work (unwrap! (map-get? creative-works { work-id: (get work-id sale) }) err-not-found))
      (current-time (unwrap-panic (get-stacks-block-info? time u0)))
    )
    (asserts! (is-eq tx-sender (get primary-creator work)) err-unauthorized)
    (asserts! (not (get is-distributed sale)) err-already-claimed)
    
    (map-set sales
      { sale-id: sale-id }
      (merge sale { 
        is-distributed: true,
        distributed-at: current-time
      })
    )
    
    (ok true)
  )
)

;; Claim Pending Balance
(define-public (claim-earnings (work-id uint))
  (let
    (
      (lookup (unwrap! (map-get? contributor-lookup { work-id: work-id, address: tx-sender }) err-not-found))
      (contributor-id (get contributor-id lookup))
      (contributor (unwrap! (map-get? contributors { work-id: work-id, contributor-id: contributor-id }) err-not-found))
      (pending-amount (get pending-balance contributor))
    )
    (asserts! (> pending-amount u0) err-no-balance)
    
    ;; Transfer funds
    (try! (as-contract (stx-transfer? pending-amount tx-sender (get address contributor))))
    
    ;; Update contributor record
    (map-set contributors
      { work-id: work-id, contributor-id: contributor-id }
      (merge contributor {
        total-earned: (+ (get total-earned contributor) pending-amount),
        pending-balance: u0
      })
    )
    
    (ok pending-amount)
  )
)

;; Remove Contributor (only before any revenue)
(define-public (remove-contributor (work-id uint) (contributor-id uint))
  (let
    (
      (work (unwrap! (map-get? creative-works { work-id: work-id }) err-not-found))
      (contributor (unwrap! (map-get? contributors { work-id: work-id, contributor-id: contributor-id }) err-not-found))
    )
    (asserts! (is-eq tx-sender (get primary-creator work)) err-unauthorized)
    (asserts! (is-eq (get total-revenue work) u0) err-invalid-state)
    
    (map-set contributors
      { work-id: work-id, contributor-id: contributor-id }
      (merge contributor { is-active: false })
    )
    
    (map-delete contributor-lookup { work-id: work-id, address: (get address contributor) })
    
    (ok true)
  )
)

;; Read-Only Functions
(define-read-only (get-work (work-id uint))
  (map-get? creative-works { work-id: work-id })
)

(define-read-only (get-contributor (work-id uint) (contributor-id uint))
  (map-get? contributors { work-id: work-id, contributor-id: contributor-id })
)

(define-read-only (get-contributor-by-address (work-id uint) (address principal))
  (match (map-get? contributor-lookup { work-id: work-id, address: address })
    lookup (map-get? contributors { work-id: work-id, contributor-id: (get contributor-id lookup) })
    none
  )
)

(define-read-only (get-sale (sale-id uint))
  (map-get? sales { sale-id: sale-id })
)

(define-read-only (get-distribution (sale-id uint) (contributor-id uint))
  (map-get? distributions { sale-id: sale-id, contributor-id: contributor-id })
)

(define-read-only (get-contributor-count (work-id uint))
  (default-to u0
    (get count
      (map-get? work-contributor-count { work-id: work-id })
    )
  )
)

(define-read-only (get-pending-earnings (work-id uint) (address principal))
  (match (map-get? contributor-lookup { work-id: work-id, address: address })
    lookup (match (map-get? contributors { work-id: work-id, contributor-id: (get contributor-id lookup) })
      contributor (ok (get pending-balance contributor))
      err-not-found
    )
    err-not-found
  )
)

(define-read-only (get-total-earnings (work-id uint) (address principal))
  (match (map-get? contributor-lookup { work-id: work-id, address: address })
    lookup (match (map-get? contributors { work-id: work-id, contributor-id: (get contributor-id lookup) })
      contributor (ok (get total-earned contributor))
      err-not-found
    )
    err-not-found
  )
)

(define-read-only (get-work-revenue (work-id uint))
  (match (map-get? creative-works { work-id: work-id })
    work (ok (get total-revenue work))
    err-not-found
  )
)

(define-read-only (calculate-contributor-share (work-id uint) (contributor-id uint) (amount uint))
  (match (map-get? contributors { work-id: work-id, contributor-id: contributor-id })
    contributor (ok (calculate-split amount (get split-percentage contributor)))
    err-not-found
  )
)

(define-read-only (get-all-contributor-ids (work-id uint))
  (ok (get-contributor-count work-id))
)