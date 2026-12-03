'use client'

import { useEffect } from 'react'
import { reportReferralVisit } from '@/lib/aggregator'
import { captureReferral } from '@/lib/referral'

// Records a KOL link click once per page load and stores the code for the swap commit.
export function ReferralCapture() {
  useEffect(() => {
    const code = captureReferral()
    if (code) reportReferralVisit(code)
  }, [])

  return null
}
