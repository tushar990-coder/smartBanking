import React from 'react';
import AuroraHubLayout, { AuroraHubActionItem } from './common/AuroraHubLayout';
import {
  AnimatedCustomerIcon,
  AnimatedSavingIcon,
  AnimatedLoanCollectionIcon,
  AnimatedJournalIcon,
  AnimatedLoanIcon,
  AnimatedInterestIcon,
  AnimatedAccountCloseIcon,
} from './common/AnimatedDashboardIcons';

interface PigmyDashboardProps {
  onNavigate?: (tab: string, params?: any) => void;
}

export default function PigmyDashboard({ onNavigate }: PigmyDashboardProps) {
  const pigmyActionButtons: AuroraHubActionItem[] = [
    {
      id: 'pigmy-agent',
      titleMr: 'पिग्मी एजंट नोंदणी',
      titleEn: 'AGENT MASTER',
      subtitleMr: 'एजंट मास्टर व कमिशन दर',
      icon: AnimatedCustomerIcon,
      tab: 'pigmy-agent',
      params: {},
      gradient: 'linear-gradient(135deg, #EA580C 0%, #B44814 55%, #7C2418 100%)',
      shadowColor: 'rgba(180, 72, 20, 0.38)',
      accentHex: '#9A3412',
    },
    {
      id: 'pigmy-account',
      titleMr: 'पिग्मी खाते उघडणे',
      titleEn: 'OPEN ACCOUNT',
      subtitleMr: 'नवीन पिग्मी ठेव खाते नोंदणी',
      icon: AnimatedSavingIcon,
      tab: 'pigmy-account',
      params: {},
      gradient: 'linear-gradient(135deg, #4ADE80 0%, #22C55E 55%, #15803D 100%)',
      shadowColor: 'rgba(34, 197, 94, 0.38)',
      accentHex: '#16A34A',
    },
    {
      id: 'pigmy-collection',
      titleMr: 'पिग्मी दैनंदिन वसुली',
      titleEn: 'COLLECTION',
      subtitleMr: 'दैनंदिन पिग्मी संकलन नोंद',
      icon: AnimatedLoanCollectionIcon,
      tab: 'pigmy-collection',
      params: {},
      gradient: 'linear-gradient(135deg, #FBBF24 0%, #F59E0B 55%, #D97706 100%)',
      shadowColor: 'rgba(245, 158, 11, 0.40)',
      accentHex: '#D97706',
    },
    {
      id: 'pigmy-daybook',
      titleMr: 'एजंट डे-बुक नोंद',
      titleEn: 'AGENT DAYBOOK',
      subtitleMr: 'एजंटनिहाय रोख ताळमेळ',
      icon: AnimatedJournalIcon,
      tab: 'pigmy-daybook',
      params: {},
      gradient: 'linear-gradient(135deg, #C084FC 0%, #9333EA 55%, #6B21A8 100%)',
      shadowColor: 'rgba(147, 51, 234, 0.38)',
      accentHex: '#7E22CE',
    },
    {
      id: 'pigmy-commission',
      titleMr: 'एजंट कमिशन वाटप',
      titleEn: 'COMMISSION',
      subtitleMr: 'मासिक एजंट कमिशन व TDS',
      icon: AnimatedLoanIcon,
      tab: 'pigmy-commission',
      params: {},
      gradient: 'linear-gradient(135deg, #F59E0B 0%, #B45309 55%, #78350F 100%)',
      shadowColor: 'rgba(180, 83, 9, 0.38)',
      accentHex: '#B45309',
    },
    {
      id: 'pigmy-interest',
      titleMr: 'पिग्मी व्याज आकारणी',
      titleEn: 'INTEREST',
      subtitleMr: 'पिग्मी खाते व्याज पोस्टिंग',
      icon: AnimatedInterestIcon,
      tab: 'pigmy-interest',
      params: {},
      gradient: 'linear-gradient(135deg, #34D399 0%, #10B981 55%, #047857 100%)',
      shadowColor: 'rgba(16, 185, 129, 0.38)',
      accentHex: '#059669',
    },
    {
      id: 'pigmy-closure',
      titleMr: 'पिग्मी विड्रॉल व खाते बंद व्यवस्थापन',
      titleEn: 'CLOSING',
      subtitleMr: 'मुदतपूर्ती व खाते समाप्ती',
      icon: AnimatedAccountCloseIcon,
      tab: 'pigmy-closure',
      params: {},
      gradient: 'linear-gradient(135deg, #FB7185 0%, #E11D48 55%, #9F1239 100%)',
      shadowColor: 'rgba(225, 29, 72, 0.36)',
      accentHex: '#BE123C',
    },
  ];

  return (
    <AuroraHubLayout
      badgeLabel="PIGMY DEPOSIT CORE HUB"
      titleMr="पिग्मी ठेव विभाग मुख्य हब"
      subtitleMr="पिग्मी एजंट नोंदणी • दैनंदिन वसुली • एजंट डे-बुक • कमिशन वाटप • व्याज आकारणी व खाते बंद"
      heroIcon={AnimatedSavingIcon}
      heroEmblemGradient="linear-gradient(135deg, #7C2418 0%, #B44814 55%, #D97706 100%)"
      heroGlowGradient="linear-gradient(135deg, #8C2D19 0%, #D97706 60%, #F59E0B 100%)"
      underlineGradient="linear-gradient(90deg, #7C2418 0%, #D97706 55%, #F59E0B 100%)"
      accentSparkleColor="#D97706"
      items={pigmyActionButtons}
      onNavigate={onNavigate}
    />
  );
}
