import { Personal } from './Felo';
import { FeloAssistant } from '../components/FeloAssistant';
import { MarketClockCard } from '../components/MarketClockCard';
import { MarketTable } from './Market';
export function Summary() {
  return (
    <div className="desk-page">
      <Personal />
      <MarketTable compact />
      <MarketClockCard />
      <FeloAssistant />
    </div>
  );
}
