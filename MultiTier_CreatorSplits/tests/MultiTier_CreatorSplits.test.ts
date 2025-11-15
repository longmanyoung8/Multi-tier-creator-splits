import { describe, it, expect, beforeEach } from 'vitest';

// Mock accounts
const accounts = {
  deployer: 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM',
  artist: 'ST1SJ3DTE5DN7X54YDH5D64R3BCB6A2AG2ZQ8YPD5',
  producer: 'ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG',
  engineer: 'ST2JHG361ZXG51QTKY2NQCVBPPRRE2KZB1HR05NNC',
  collaborator: 'ST2NEB84ASENDXKYGJPQW86YXQCEFEX2ZQPG87ND',
  buyer: 'ST2REHHS5J3CERCRBEPMGH7921Q6PYKAADT7JP2VB',
};

// Simulated contract state
let contractState = {
  workNonce: 0,
  saleNonce: 0,
  maxContributors: 20,
  creativeWorks: new Map(),
  contributors: new Map(),
  workContributorCount: new Map(),
  sales: new Map(),
  distributions: new Map(),
  contributorLookup: new Map(),
  stxBalances: new Map(),
  currentTime: Date.now(),
};

// Initialize balances
contractState.stxBalances.set(accounts.artist, 1000000);
contractState.stxBalances.set(accounts.producer, 0);
contractState.stxBalances.set(accounts.engineer, 0);
contractState.stxBalances.set(accounts.collaborator, 0);
contractState.stxBalances.set(accounts.buyer, 1000000);
contractState.stxBalances.set('contract', 0);

// Mock contract functions
const contract = {
  callPublic(method, args, sender) {
    switch (method) {
      case 'create-work':
        contractState.workNonce++;
        const workId = contractState.workNonce;
        contractState.creativeWorks.set(workId, {
          title: args[0],
          description: args[1],
          workType: args[2],
          primaryCreator: sender,
          totalContributors: 0,
          isActive: true,
          totalRevenue: 0,
          totalSales: 0,
          createdAt: contractState.currentTime,
        });
        contractState.workContributorCount.set(workId, 0);
        return { type: 'ok', value: workId };

      case 'add-contributor':
        const addWorkId = args[0];
        const work = contractState.creativeWorks.get(addWorkId);
        if (!work) return { type: 'error', value: 101 };
        if (sender !== work.primaryCreator) return { type: 'error', value: 102 };
        
        const currentCount = contractState.workContributorCount.get(addWorkId);
        if (currentCount >= contractState.maxContributors) return { type: 'error', value: 108 };
        
        const splitPercentage = args[3];
        if (splitPercentage <= 0 || splitPercentage > 10000) return { type: 'error', value: 106 };
        
        const contributorAddress = args[1];
        const lookupKey = `${addWorkId}-${contributorAddress}`;
        if (contractState.contributorLookup.has(lookupKey)) {
          return { type: 'error', value: 103 };
        }
        
        const newContributorId = currentCount + 1;
        const contributorKey = `${addWorkId}-${newContributorId}`;
        
        contractState.contributors.set(contributorKey, {
          address: contributorAddress,
          role: args[2],
          splitPercentage: splitPercentage,
          contributionType: args[4],
          isActive: true,
          totalEarned: 0,
          pendingBalance: 0,
        });
        
        contractState.contributorLookup.set(lookupKey, newContributorId);
        contractState.workContributorCount.set(addWorkId, newContributorId);
        work.totalContributors = newContributorId;
        
        return { type: 'ok', value: newContributorId };

      case 'update-contributor-split':
        const updateWorkId = args[0];
        const updateWork = contractState.creativeWorks.get(updateWorkId);
        if (!updateWork) return { type: 'error', value: 101 };
        if (sender !== updateWork.primaryCreator) return { type: 'error', value: 102 };
        
        const contributorId = args[1];
        const contributorKey = `${updateWorkId}-${contributorId}`;
        const contributor = contractState.contributors.get(contributorKey);
        if (!contributor) return { type: 'error', value: 101 };
        
        const newSplit = args[2];
        if (newSplit <= 0 || newSplit > 10000) return { type: 'error', value: 106 };
        
        contributor.splitPercentage = newSplit;
        return { type: 'ok', value: true };

      case 'record-sale':
        const saleWorkId = args[0];
        const saleWork = contractState.creativeWorks.get(saleWorkId);
        if (!saleWork) return { type: 'error', value: 101 };
        if (!saleWork.isActive) return { type: 'error', value: 104 };
        
        const amount = args[1];
        if (amount <= 0) return { type: 'error', value: 105 };
        
        const buyerBalance = contractState.stxBalances.get(sender);
        if (buyerBalance < amount) return { type: 'error', value: 105 };
        
        // Transfer to contract
        contractState.stxBalances.set(sender, buyerBalance - amount);
        contractState.stxBalances.set('contract', 
          contractState.stxBalances.get('contract') + amount);
        
        contractState.saleNonce++;
        const saleId = contractState.saleNonce;
        
        contractState.sales.set(saleId, {
          workId: saleWorkId,
          buyer: sender,
          amount: amount,
          saleType: args[2],
          isDistributed: false,
          distributedAt: 0,
          createdAt: contractState.currentTime,
        });
        
        saleWork.totalRevenue += amount;
        saleWork.totalSales += 1;
        
        return { type: 'ok', value: saleId };

      case 'distribute-to-contributor':
        const distSaleId = args[0];
        const distContributorId = args[1];
        const sale = contractState.sales.get(distSaleId);
        if (!sale) return { type: 'error', value: 101 };
        
        const distWork = contractState.creativeWorks.get(sale.workId);
        if (sender !== distWork.primaryCreator) return { type: 'error', value: 102 };
        
        const distKey = `${sale.workId}-${distContributorId}`;
        const distContributor = contractState.contributors.get(distKey);
        if (!distContributor) return { type: 'error', value: 101 };
        
        const distRecordKey = `${distSaleId}-${distContributorId}`;
        if (contractState.distributions.has(distRecordKey)) {
          return { type: 'error', value: 109 };
        }
        
        const splitAmount = Math.floor((sale.amount * distContributor.splitPercentage) / 10000);
        
        contractState.distributions.set(distRecordKey, {
          contributor: distContributor.address,
          amount: splitAmount,
          isClaimed: false,
          claimedAt: 0,
        });
        
        distContributor.pendingBalance += splitAmount;
        
        return { type: 'ok', value: splitAmount };

      case 'mark-sale-distributed':
        const markSaleId = args[0];
        const markSale = contractState.sales.get(markSaleId);
        if (!markSale) return { type: 'error', value: 101 };
        
        const markWork = contractState.creativeWorks.get(markSale.workId);
        if (sender !== markWork.primaryCreator) return { type: 'error', value: 102 };
        if (markSale.isDistributed) return { type: 'error', value: 109 };
        
        markSale.isDistributed = true;
        markSale.distributedAt = contractState.currentTime;
        
        return { type: 'ok', value: true };

      case 'claim-earnings':
        const claimWorkId = args[0];
        const claimLookupKey = `${claimWorkId}-${sender}`;
        const lookupContribId = contractState.contributorLookup.get(claimLookupKey);
        if (!lookupContribId) return { type: 'error', value: 101 };
        
        const claimContribKey = `${claimWorkId}-${lookupContribId}`;
        const claimContrib = contractState.contributors.get(claimContribKey);
        if (!claimContrib) return { type: 'error', value: 101 };
        
        const pendingAmount = claimContrib.pendingBalance;
        if (pendingAmount <= 0) return { type: 'error', value: 110 };
        
        // Transfer from contract to contributor
        contractState.stxBalances.set('contract', 
          contractState.stxBalances.get('contract') - pendingAmount);
        contractState.stxBalances.set(claimContrib.address, 
          contractState.stxBalances.get(claimContrib.address) + pendingAmount);
        
        claimContrib.totalEarned += pendingAmount;
        claimContrib.pendingBalance = 0;
        
        return { type: 'ok', value: pendingAmount };

      case 'remove-contributor':
        const removeWorkId = args[0];
        const removeContribId = args[1];
        const removeWork = contractState.creativeWorks.get(removeWorkId);
        if (!removeWork) return { type: 'error', value: 101 };
        if (sender !== removeWork.primaryCreator) return { type: 'error', value: 102 };
        if (removeWork.totalRevenue !== 0) return { type: 'error', value: 104 };
        
        const removeKey = `${removeWorkId}-${removeContribId}`;
        const removeContrib = contractState.contributors.get(removeKey);
        if (!removeContrib) return { type: 'error', value: 101 };
        
        removeContrib.isActive = false;
        const removeLookupKey = `${removeWorkId}-${removeContrib.address}`;
        contractState.contributorLookup.delete(removeLookupKey);
        
        return { type: 'ok', value: true };

      default:
        return { type: 'error', value: 999 };
    }
  },

  callReadOnly(method, args) {
    switch (method) {
      case 'get-work':
        const work = contractState.creativeWorks.get(args[0]);
        return work ? { type: 'some', value: work } : { type: 'none' };

      case 'get-contributor':
        const key = `${args[0]}-${args[1]}`;
        const contributor = contractState.contributors.get(key);
        return contributor ? { type: 'some', value: contributor } : { type: 'none' };

      case 'get-contributor-by-address':
        const lookupKey = `${args[0]}-${args[1]}`;
        const contribId = contractState.contributorLookup.get(lookupKey);
        if (!contribId) return { type: 'none' };
        
        const contribKey = `${args[0]}-${contribId}`;
        const contrib = contractState.contributors.get(contribKey);
        return contrib ? { type: 'some', value: contrib } : { type: 'none' };

      case 'get-sale':
        const sale = contractState.sales.get(args[0]);
        return sale ? { type: 'some', value: sale } : { type: 'none' };

      case 'get-distribution':
        const distKey = `${args[0]}-${args[1]}`;
        const dist = contractState.distributions.get(distKey);
        return dist ? { type: 'some', value: dist } : { type: 'none' };

      case 'get-contributor-count':
        return contractState.workContributorCount.get(args[0]) || 0;

      case 'get-pending-earnings':
        const pendingLookupKey = `${args[0]}-${args[1]}`;
        const pendingContribId = contractState.contributorLookup.get(pendingLookupKey);
        if (!pendingContribId) return { type: 'error', value: 101 };
        
        const pendingKey = `${args[0]}-${pendingContribId}`;
        const pendingContrib = contractState.contributors.get(pendingKey);
        if (!pendingContrib) return { type: 'error', value: 101 };
        
        return { type: 'ok', value: pendingContrib.pendingBalance };

      case 'get-total-earnings':
        const totalLookupKey = `${args[0]}-${args[1]}`;
        const totalContribId = contractState.contributorLookup.get(totalLookupKey);
        if (!totalContribId) return { type: 'error', value: 101 };
        
        const totalKey = `${args[0]}-${totalContribId}`;
        const totalContrib = contractState.contributors.get(totalKey);
        if (!totalContrib) return { type: 'error', value: 101 };
        
        return { type: 'ok', value: totalContrib.totalEarned };

      case 'calculate-contributor-share':
        const calcKey = `${args[0]}-${args[1]}`;
        const calcContrib = contractState.contributors.get(calcKey);
        if (!calcContrib) return { type: 'error', value: 101 };
        
        const share = Math.floor((args[2] * calcContrib.splitPercentage) / 10000);
        return { type: 'ok', value: share };

      default:
        return null;
    }
  },
};

describe('Multi-Tier Creator Splits Contract Tests', () => {
  beforeEach(() => {
    // Reset contract state
    contractState = {
      workNonce: 0,
      saleNonce: 0,
      maxContributors: 20,
      creativeWorks: new Map(),
      contributors: new Map(),
      workContributorCount: new Map(),
      sales: new Map(),
      distributions: new Map(),
      contributorLookup: new Map(),
      stxBalances: new Map(),
      currentTime: Date.now(),
    };
    
    contractState.stxBalances.set(accounts.artist, 1000000);
    contractState.stxBalances.set(accounts.producer, 0);
    contractState.stxBalances.set(accounts.engineer, 0);
    contractState.stxBalances.set(accounts.collaborator, 0);
    contractState.stxBalances.set(accounts.buyer, 1000000);
    contractState.stxBalances.set('contract', 0);
  });

  it('should create a creative work', () => {
    const result = contract.callPublic(
      'create-work',
      ['My Song', 'Original track', 'music'],
      accounts.artist
    );

    expect(result.type).toBe('ok');
    expect(result.value).toBe(1);

    const work = contract.callReadOnly('get-work', [1]);
    expect(work.type).toBe('some');
    expect(work.value.title).toBe('My Song');
    expect(work.value.primaryCreator).toBe(accounts.artist);
  });

  it('should add multiple contributors with different splits', () => {
    // Create work
    contract.callPublic(
      'create-work',
      ['Hit Song', 'Collaborative track', 'music'],
      accounts.artist
    );

    // Add artist (40%)
    const result1 = contract.callPublic(
      'add-contributor',
      [1, accounts.artist, 'Lead Artist', 4000, 'Vocals and lyrics'],
      accounts.artist
    );
    expect(result1.type).toBe('ok');
    expect(result1.value).toBe(1);

    // Add producer (30%)
    const result2 = contract.callPublic(
      'add-contributor',
      [1, accounts.producer, 'Producer', 3000, 'Beat production'],
      accounts.artist
    );
    expect(result2.type).toBe('ok');
    expect(result2.value).toBe(2);

    // Add engineer (20%)
    const result3 = contract.callPublic(
      'add-contributor',
      [1, accounts.engineer, 'Engineer', 2000, 'Mixing and mastering'],
      accounts.artist
    );
    expect(result3.type).toBe('ok');
    expect(result3.value).toBe(3);

    // Add collaborator (10%)
    const result4 = contract.callPublic(
      'add-contributor',
      [1, accounts.collaborator, 'Collaborator', 1000, 'Additional vocals'],
      accounts.artist
    );
    expect(result4.type).toBe('ok');
    expect(result4.value).toBe(4);

    const count = contract.callReadOnly('get-contributor-count', [1]);
    expect(count).toBe(4);
  });

  it('should update contributor split', () => {
    contract.callPublic(
      'create-work',
      ['Track', 'Music', 'music'],
      accounts.artist
    );
    contract.callPublic(
      'add-contributor',
      [1, accounts.producer, 'Producer', 3000, 'Production'],
      accounts.artist
    );

    // Update split from 30% to 35%
    const result = contract.callPublic(
      'update-contributor-split',
      [1, 1, 3500],
      accounts.artist
    );

    expect(result.type).toBe('ok');

    const contributor = contract.callReadOnly('get-contributor', [1, 1]);
    expect(contributor.value.splitPercentage).toBe(3500);
  });

  it('should record a sale', () => {
    contract.callPublic(
      'create-work',
      ['Album', 'Full album', 'music'],
      accounts.artist
    );

    const initialBuyerBalance = contractState.stxBalances.get(accounts.buyer);

    const result = contract.callPublic(
      'record-sale',
      [1, 100000, 'purchase'],
      accounts.buyer
    );

    expect(result.type).toBe('ok');
    expect(result.value).toBe(1);

    expect(contractState.stxBalances.get(accounts.buyer)).toBe(initialBuyerBalance - 100000);
    expect(contractState.stxBalances.get('contract')).toBe(100000);

    const sale = contract.callReadOnly('get-sale', [1]);
    expect(sale.value.amount).toBe(100000);
  });

  it('should distribute revenue to contributors', () => {
    // Setup
    contract.callPublic(
      'create-work',
      ['Song', 'Pop song', 'music'],
      accounts.artist
    );
    contract.callPublic(
      'add-contributor',
      [1, accounts.artist, 'Artist', 5000, 'Main artist'], // 50%
      accounts.artist
    );
    contract.callPublic(
      'add-contributor',
      [1, accounts.producer, 'Producer', 3000, 'Production'], // 30%
      accounts.artist
    );
    contract.callPublic(
      'add-contributor',
      [1, accounts.engineer, 'Engineer', 2000, 'Engineering'], // 20%
      accounts.artist
    );

    // Record sale
    contract.callPublic('record-sale', [1, 100000, 'stream'], accounts.buyer);

    // Distribute to each contributor
    const dist1 = contract.callPublic('distribute-to-contributor', [1, 1], accounts.artist);
    expect(dist1.type).toBe('ok');
    expect(dist1.value).toBe(50000); // 50% of 100000

    const dist2 = contract.callPublic('distribute-to-contributor', [1, 2], accounts.artist);
    expect(dist2.type).toBe('ok');
    expect(dist2.value).toBe(30000); // 30% of 100000

    const dist3 = contract.callPublic('distribute-to-contributor', [1, 3], accounts.artist);
    expect(dist3.type).toBe('ok');
    expect(dist3.value).toBe(20000); // 20% of 100000

    // Check pending balances
    const pending1 = contract.callReadOnly('get-pending-earnings', [1, accounts.artist]);
    expect(pending1.value).toBe(50000);

    const pending2 = contract.callReadOnly('get-pending-earnings', [1, accounts.producer]);
    expect(pending2.value).toBe(30000);

    const pending3 = contract.callReadOnly('get-pending-earnings', [1, accounts.engineer]);
    expect(pending3.value).toBe(20000);
  });

  it('should prevent double distribution to same contributor', () => {
    contract.callPublic('create-work', ['Work', 'Test', 'music'], accounts.artist);
    contract.callPublic('add-contributor', [1, accounts.producer, 'Producer', 5000, 'Work'], accounts.artist);
    contract.callPublic('record-sale', [1, 10000, 'sale'], accounts.buyer);

    // First distribution
    const result1 = contract.callPublic('distribute-to-contributor', [1, 1], accounts.artist);
    expect(result1.type).toBe('ok');

    // Try to distribute again
    const result2 = contract.callPublic('distribute-to-contributor', [1, 1], accounts.artist);
    expect(result2.type).toBe('error');
    expect(result2.value).toBe(109); // err-already-claimed
  });

  it('should claim earnings', () => {
    // Setup
    contract.callPublic('create-work', ['Song', 'Music', 'music'], accounts.artist);
    contract.callPublic('add-contributor', [1, accounts.producer, 'Producer', 6000, 'Production'], accounts.artist);
    contract.callPublic('record-sale', [1, 50000, 'license'], accounts.buyer);
    contract.callPublic('distribute-to-contributor', [1, 1], accounts.artist);

    const initialBalance = contractState.stxBalances.get(accounts.producer);

    // Claim earnings
    const result = contract.callPublic('claim-earnings', [1], accounts.producer);

    expect(result.type).toBe('ok');
    expect(result.value).toBe(30000); // 60% of 50000

    expect(contractState.stxBalances.get(accounts.producer)).toBe(initialBalance + 30000);
    expect(contractState.stxBalances.get('contract')).toBe(20000); // 50000 - 30000

    const total = contract.callReadOnly('get-total-earnings', [1, accounts.producer]);
    expect(total.value).toBe(30000);

    const pending = contract.callReadOnly('get-pending-earnings', [1, accounts.producer]);
    expect(pending.value).toBe(0);
  });

  it('should mark sale as distributed', () => {
    contract.callPublic('create-work', ['Work', 'Test', 'art'], accounts.artist);
    contract.callPublic('record-sale', [1, 10000, 'sale'], accounts.buyer);

    const result = contract.callPublic('mark-sale-distributed', [1], accounts.artist);

    expect(result.type).toBe('ok');

    const sale = contract.callReadOnly('get-sale', [1]);
    expect(sale.value.isDistributed).toBe(true);
  });

  it('should calculate contributor shares correctly', () => {
    contract.callPublic('create-work', ['Project', 'Dev project', 'code'], accounts.artist);
    contract.callPublic('add-contributor', [1, accounts.producer, 'Developer', 2500, 'Coding'], accounts.artist);

    // Calculate 25% of 80000
    const result = contract.callReadOnly('calculate-contributor-share', [1, 1, 80000]);
    expect(result.type).toBe('ok');
    expect(result.value).toBe(20000); // 25% of 80000
  });

  it('should handle complex multi-sale scenario', () => {
    // Setup work with contributors
    contract.callPublic('create-work', ['Album', 'Music album', 'music'], accounts.artist);
    contract.callPublic('add-contributor', [1, accounts.artist, 'Artist', 4000, 'Main'], accounts.artist); // 40%
    contract.callPublic('add-contributor', [1, accounts.producer, 'Producer', 3500, 'Production'], accounts.artist); // 35%
    contract.callPublic('add-contributor', [1, accounts.engineer, 'Engineer', 2500, 'Engineering'], accounts.artist); // 25%

    // First sale
    contract.callPublic('record-sale', [1, 100000, 'digital'], accounts.buyer);
    contract.callPublic('distribute-to-contributor', [1, 1], accounts.artist);
    contract.callPublic('distribute-to-contributor', [1, 2], accounts.artist);
    contract.callPublic('distribute-to-contributor', [1, 3], accounts.artist);
    contract.callPublic('mark-sale-distributed', [1], accounts.artist);

    // Second sale
    contract.callPublic('record-sale', [1, 50000, 'stream'], accounts.buyer);
    contract.callPublic('distribute-to-contributor', [2, 1], accounts.artist);
    contract.callPublic('distribute-to-contributor', [2, 2], accounts.artist);
    contract.callPublic('distribute-to-contributor', [2, 3], accounts.artist);

    // Check accumulated pending balances
    const artistPending = contract.callReadOnly('get-pending-earnings', [1, accounts.artist]);
    expect(artistPending.value).toBe(60000); // 40% of (100000 + 50000)

    const producerPending = contract.callReadOnly('get-pending-earnings', [1, accounts.producer]);
    expect(producerPending.value).toBe(52500); // 35% of (100000 + 50000)

    const engineerPending = contract.callReadOnly('get-pending-earnings', [1, accounts.engineer]);
    expect(engineerPending.value).toBe(37500); // 25% of (100000 + 50000)

    // Claim all
    contract.callPublic('claim-earnings', [1], accounts.artist);
    contract.callPublic('claim-earnings', [1], accounts.producer);
    contract.callPublic('claim-earnings', [1], accounts.engineer);

    expect(contractState.stxBalances.get(accounts.artist)).toBe(1060000); // 1000000 + 60000
    expect(contractState.stxBalances.get(accounts.producer)).toBe(52500);
    expect(contractState.stxBalances.get(accounts.engineer)).toBe(37500);
  });

  it('should prevent unauthorized users from distributing', () => {
    contract.callPublic('create-work', ['Work', 'Test', 'art'], accounts.artist);
    contract.callPublic('add-contributor', [1, accounts.producer, 'Contrib', 5000, 'Work'], accounts.artist);
    contract.callPublic('record-sale', [1, 10000, 'sale'], accounts.buyer);

    const result = contract.callPublic('distribute-to-contributor', [1, 1], accounts.producer);

    expect(result.type).toBe('error');
    expect(result.value).toBe(102); // err-unauthorized
  });

  it('should remove contributor before revenue', () => {
    contract.callPublic('create-work', ['Work', 'Test', 'video'], accounts.artist);
    contract.callPublic('add-contributor', [1, accounts.collaborator, 'Helper', 1000, 'Help'], accounts.artist);

    const result = contract.callPublic('remove-contributor', [1, 1], accounts.artist);

    expect(result.type).toBe('ok');

    const contributor = contract.callReadOnly('get-contributor', [1, 1]);
    expect(contributor.value.isActive).toBe(false);
  });
});