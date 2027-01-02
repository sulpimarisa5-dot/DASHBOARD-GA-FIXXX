import { MayapadaDatePicker } from '../../ui/MayapadaDatePicker';
import { CheckCircle2, Download, Eye, Plus, RefreshCw, Search, Wrench } from 'lucide-react';
import { SignaturePad } from '../SignaturePad';
import { buildParkingCardHistoryPdf, downloadParkingCardHistoryPdf } from '../../../utils/parkingCardHistoryPdf';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ErpRoleCode,
  MasterItemRecord,
  ParkingTransactionRecord,
  RolePermissionEntry,
} from '../../../types/erp';
import { erpApi } from '../../../utils/erpApi';
import { useRemoteRefresh } from '../../../utils/useRemoteRefresh';
import {
  calculateNetRevenue,
  formatIdr,
  formatShortIdr,
  hasModulePermission,
} from '../../../utils/erpLogic';
import { exportRowsToExcel } from '../../../utils/exportUtils';
import { loadLocalCollection, saveLocalCollection } from '../../../utils/localErpStore';
import {
  normalizePlateInput,
  validateEvenPlate,
  validateOddPlate,
} from '../../../utils/plateValidation';
import { DonutStatusChart, HorizontalBarBreakdown, RevenueBarChart } from '../ErpCharts';
import { CameraCaptureModal } from '../CameraCaptureModal';

interface ParkingRevenueModuleProps {
  section?: 'member' | 'bulanan';
  token: string;
  roleCode: ErpRoleCode;
  permissions: RolePermissionEntry[];
  userName: string;
  masterItems: MasterItemRecord[];
  onChecklistChanged?: () => void | Promise<void>;
}

export function ParkingRevenueModule({
  section = 'bulanan',
  token,
  roleCode,
  permissions,
  userName,
  masterItems,
  onChecklistChanged,
}: ParkingRevenueModuleProps) {
  const [transactions, setTransactions] = useState<ParkingTransactionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [periodMode, setPeriodMode] = useState<'Harian' | 'Mingguan' | 'Bulanan' | 'Tahunan'>('Bulanan');
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Create form
  const [txDate, setTxDate] = useState('2026-11-30');
  const [shift, setShift] = useState<'Pagi' | 'Siang' | 'Malam'>('Siang');
  const [cashier, setCashier] = useState('Sari Dewi');
  const [parkingType, setParkingType] = useState('Mobil Umum / Pasien');
  const [txCount, setTxCount] = useState('320');
  const [gross, setGross] = useState('4800000');
  const [discount, setDiscount] = useState('100000');
  const [refund, setRefund] = useState('0');
  const [cashPay, setCashPay] = useState('1500000');
  const [nonCashPay, setNonCashPay] = useState('3200000');
  const [settlementStatus, setSettlementStatus] = useState<'Settled' | 'Pending' | 'Selisih'>('Settled');
  const [notes, setNotes] = useState('');

  const canCreate = hasModulePermission(roleCode, permissions, 'parking-revenue', 'create');
  const canEdit = hasModulePermission(roleCode, permissions, 'parking-revenue', 'edit');
  const parkingTypeOptions = (masterItems||[]).filter((m) => m.categoryType === 'parking_type');

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await erpApi.getParkingRevenue(token);
      setTransactions(Array.isArray(res?.transactions)?res.transactions:[]);
    } catch (err) {
      if (!silent) setError(err instanceof Error ? err.message : 'Gagal memuat pendapatan parkir.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    load();
  }, [load]);

  const filtered = useMemo(() => {
    return transactions.filter((t) => {
      if (shiftFilter !== 'ALL' && t.shift !== shiftFilter) return false;
      if (typeFilter !== 'ALL' && t.parkingType !== typeFilter) return false;
      if (statusFilter !== 'ALL' && t.settlementStatus !== statusFilter) return false;
      return true;
    });
  }, [transactions, shiftFilter, typeFilter, statusFilter]);

  const liveNet = calculateNetRevenue(Number(gross), Number(discount), Number(refund));

  const totalNet = filtered.reduce((a, b) => a + b.netRevenue, 0);
  const totalTx = filtered.reduce((a, b) => a + b.transactionCount, 0);
  const totalCash = filtered.reduce((a, b) => a + b.cashPayment, 0);
  const totalNonCash = filtered.reduce((a, b) => a + b.nonCashPayment, 0);

  const byShift = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of filtered) map.set(t.shift, (map.get(t.shift) ?? 0) + t.netRevenue);
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [filtered]);

  const byCashier = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of filtered) map.set(t.cashier, (map.get(t.cashier) ?? 0) + t.netRevenue);
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [filtered]);

  const byType = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of filtered) map.set(t.parkingType, (map.get(t.parkingType) ?? 0) + t.netRevenue);
    return Array.from(map.entries()).map(([label, value]) => ({ label, value }));
  }, [filtered]);

  const trendSeries = useMemo(() => {
    const map = new Map<string, { value: number; secondary: number }>();
    for (const t of [...filtered].reverse()) {
      const key =
        periodMode === 'Bulanan'
          ? t.txDate.slice(0, 7)
          : periodMode === 'Tahunan'
          ? t.txDate.slice(0, 4)
          : periodMode === 'Mingguan'
          ? `W-${t.txDate.slice(5, 10)}`
          : t.txDate.slice(5);
      const cur = map.get(key) ?? { value: 0, secondary: 0 };
      cur.value += t.netRevenue;
      cur.secondary += t.nonCashPayment;
      map.set(key, cur);
    }
    return Array.from(map.entries()).slice(-7).map(([label, v]) => ({ label, ...v }));
  }, [filtered, periodMode]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await erpApi.createParkingTransaction(token, {
        txDate,
        shift,
        cashier,
        parkingType,
        transactionCount: Number(txCount) || 0,
        grossRevenue: Number(gross) || 0,
        discount: Number(discount) || 0,
        refund: Number(refund) || 0,
        cashPayment: Number(cashPay) || 0,
        nonCashPayment: Number(nonCashPay) || 0,
        settlementStatus,
        notes,
      });
      setOpen(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan transaksi parkir.');
    }
  };

  const handleSettle = async (id: string) => {
    try {
      await erpApi.updateParkingTransaction(token, id, { settlementStatus: 'Settled' });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal melakukan settlement.');
    }
  };

  // Normalisasi yang sama untuk mount dan reload remote/storage: semua
  // nilai member menjadi string agar tampilan tidak berubah bentuk.
  const loadMembers = useCallback((): Array<Record<string, string>> => {
    const raw = loadLocalCollection<any>('parkingMembers');
    return Array.isArray(raw)
      ? raw
          .filter((m) => m && typeof m === 'object')
          .map((m) =>
            Object.fromEntries(Object.entries(m).map(([k, v]) => [k, String(v ?? '')])),
          )
      : [];
  }, []);
  const [members, setMembers] = useState<Array<Record<string, string>>>(loadMembers);
  // Mount: baca ulang member dari storage terkini (data perangkat lain
  // bisa tiba sesudah state awal terbentuk).
  useEffect(() => {
    setMembers(loadMembers());
  }, [loadMembers]);
  const [memberChoiceOpen, setMemberChoiceOpen] = useState(false);
  const [memberMode, setMemberMode] = useState<'baru'|'hilang'>('baru');
  const [memberCameraOpen, setMemberCameraOpen] = useState(false);
  const [kehilanganList, setKehilanganList] = useState<string[]>(['']);
  const [memberFormOpen, setMemberFormOpen] = useState(false);
  const [memberForm, setMemberForm] = useState<Record<string,string>>({ tanggal:'', idKaryawan:'', nama:'', jenisKendaraan:'Mobil', nopol:'', nopolGanjil:'', nopolGenap:'', nomorKartu:'', stnk:'', namaSerah:'', namaTerima:'', ttdSerah:'', ttdTerima:'' });
  const [memberSearch,setMemberSearch]=useState(''); const [memberVehicleFilter,setMemberVehicleFilter]=useState('ALL');
  const [memberHistory,setMemberHistory]=useState<any>(null); const [memberStatusTarget,setMemberStatusTarget]=useState<any>(null);
  const [memberStatus,setMemberStatus]=useState('Active'); const [memberCatatan,setMemberCatatan]=useState(''); const [tindakanNamaUnitGA,setTindakanNamaUnitGA]=useState(''); const [tindakanTtdUnitGA,setTindakanTtdUnitGA]=useState(''); const [tindakanNamaKaryawan,setTindakanNamaKaryawan]=useState(''); const [tindakanTtdKaryawan,setTindakanTtdKaryawan]=useState('');
  const localToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const memberStatusLabel=(st:string)=>st==='Lost'?'Hilang':st==='Active'?'Aktif':'Tidak Aktif';
  const memberSubmittingRef = useRef(false);

  // Transaksi DAN member parkir karyawan dari perangkat/tab lain (sebelumnya
  // hanya member yang tersinkron, transaksi load-once). Ditunda selama
  // form transaksi/member/status/riwayat terbuka.
  useRemoteRefresh(
    async () => {
      setMembers(loadMembers());
      await load(true);
    },
    {
      canRefresh: () =>
        !open &&
        !memberChoiceOpen &&
        !memberFormOpen &&
        !memberCameraOpen &&
        !memberHistory &&
        !memberStatusTarget,
      extraSources: ['parkingMembers'],
    },
  );
  const memberEventTime=(m:any)=>String(m.updatedAt||m.tanggalTindakan||m.tanggal||'');
  const parseKehilanganList=(m:any):string[]=>{const out=new Map<number,string>();let hasJson=false;try{const k=m.kehilangan?JSON.parse(m.kehilangan):null;if(Array.isArray(k)){hasJson=true;k.forEach((v:any,j:number)=>{if(String(v||'').trim())out.set(j+1,String(v).trim());});}}catch{} if(!hasJson){for(const seg of String(m.catatan||'').split(' | ')){const x=seg.trim().match(/^Kehilangan\s*(\d+)\s*:\s*(.+)$/i);if(x&&x[2].trim()&&!out.has(Number(x[1])))out.set(Number(x[1]),x[2].trim());}} const max=out.size?Math.max(...out.keys()):0;return Array.from({length:max},(_,i)=>out.get(i+1)||'');};
  const memberTindakanHistory=(m:any)=>{try{const h=m.tindakanHistory?JSON.parse(m.tindakanHistory):[];if(Array.isArray(h)&&h.length)return h;}catch{} return m.tanggalTindakan?[{tanggal:m.tanggalTindakan,status:m.status,catatan:m.catatan,namaUnitGA:m.tindakanNamaUnitGA,ttdUnitGA:m.tindakanTtdUnitGA,namaKaryawan:m.tindakanNamaKaryawan,ttdKaryawan:m.tindakanTtdKaryawan}]:[];};
  const memberGroup=(jenis:string,nomor:string,source=members)=>source.filter((m:any)=>m.jenisKendaraan===jenis&&m.nomorKartu===nomor).slice().sort((a:any,b:any)=>`${memberEventTime(a)}|${a.tanggal||''}|${a.id||''}`.localeCompare(`${memberEventTime(b)}|${b.tanggal||''}|${b.id||''}`));
  const memberCanonicalStatus=(group:any[])=>{
    const statuses=[...new Set(group.map((m:any)=>m.status||'Active'))];
    if(statuses.length===1)return statuses[0];
    let bestTime=''; let bestStatus='Active';
    for(const m of group){
      const t=String(m.updatedAt||m.tanggal||''); const st=m.statusAtEvent||(m.mode==='hilang'?'Lost':m.status||'Active');
      if(t>=bestTime){bestTime=t;bestStatus=st;}
      for(const h of memberTindakanHistory(m)){const ht=String(h.tanggal||'');if(ht>=bestTime&&h.status){bestTime=ht;bestStatus=h.status;}}
    }
    return bestStatus;
  };
  const memberCurrentOwner=(group:any[])=>{const sorted=memberGroup(group[0]?.jenisKendaraan,group[0]?.nomorKartu,group);return [...sorted].reverse().find((m:any)=>m.mode!=='hilang')||sorted[sorted.length-1];};
  const memberLatestTindakan=(group:any[])=>{const owner=memberCurrentOwner(group);const since=String(owner?.updatedAt||owner?.tanggal||'');const all=group.flatMap((m:any)=>memberTindakanHistory(m)).filter((h:any)=>!since||String(h.tanggal||'')>=since.slice(0,10)).sort((a:any,b:any)=>String(a.tanggal||'').localeCompare(String(b.tanggal||'')));return all[all.length-1];};
  const memberCurrentCatatan=(group:any[])=>{
    const owner=memberCurrentOwner(group);
    const kehilangan=new Map<number,string>();
    for(const m of group) if(owner&&m.idKaryawan===owner.idKaryawan) parseKehilanganList(m).forEach((v,j)=>{if(v)kehilangan.set(j+1,v);});
    const parts:string[]=[];
    if(kehilangan.size)parts.push([...kehilangan.entries()].sort((a,b)=>a[0]-b[0]).map(([i,v])=>`Kehilangan ${i}: ${v}`).join(', '));
    const t=memberLatestTindakan(group);
    if(t?.catatan)parts.push(String(t.catatan).trim());
    return parts.length?parts.join(' | '):'-';
  };
  const memberRows = (()=>{
    const groups=new Map<string,any[]>();
    for(const m of members){if(memberVehicleFilter!=='ALL'&&m.jenisKendaraan!==memberVehicleFilter)continue;const k=`${m.jenisKendaraan}|${m.nomorKartu}`;groups.set(k,[...(groups.get(k)||[]),m]);}
    const q=memberSearch.trim().toLowerCase();
    const out:any[]=[];
    for(const groupRaw of groups.values()){
      const group=memberGroup(groupRaw[0].jenisKendaraan,groupRaw[0].nomorKartu,groupRaw);
      const rep=group[group.length-1];
      if(q){
        const matches=(m:any)=>(JSON.stringify(m)+' '+memberStatusLabel(memberCanonicalStatus(group))+' '+memberCanonicalStatus(group)).toLowerCase().includes(q);
        if(!group.some(matches))continue; // old owner searchable, row stays current owner
      }
      out.push({...rep,status:memberCanonicalStatus(group),_group:group});
    }
    return out.sort((a,b)=>`${a.jenisKendaraan}|${a.nomorKartu}`.localeCompare(`${b.jenisKendaraan}|${b.nomorKartu}`,undefined,{numeric:true}));
  })();
  const [memberError,setMemberError]=useState('');
  const emptyMemberForm=()=>({ tanggal:'', idKaryawan:'', nama:'', unitBagian:'', nomorHubungi:'', jenisKendaraan:'Mobil', nopol:'', nopolGanjil:'', nopolGenap:'', nomorKartu:'', stnk:'', namaSerah:'', namaTerima:'', ttdSerah:'', ttdTerima:'' });
  const closeMemberForm=()=>{setMemberFormOpen(false);setMemberForm(emptyMemberForm());setKehilanganList(['']);setMemberMode('baru');};
  const memberCatatanOf=(m:any)=>{const k=parseKehilanganList(m);const parts:string[]=[];if(k.length)parts.push(k.map((v:string,j:number)=>`Kehilangan ${j+1}: ${v}`).join(', '));const c=String(m.catatan||'').trim();if(c&&!/Kehilangan\s*\d+\s*:/i.test(c)&&!parts.join(' ').includes(c))parts.push(c);return parts.length?parts.join(' | '):'-';};
  const memberStatusColor=(status:string)=>status==='Active'?'bg-emerald-50 text-emerald-700':status==='Lost'?'bg-red-50 text-red-700':'bg-slate-100 text-slate-600';
  const memberKehilanganPrev=(id:string,nomorKartu?:string,jenis?:string,source=members)=>{const merged=new Map<number,string>();source.filter((m:any)=>m.idKaryawan===id&&(!nomorKartu||m.nomorKartu===nomorKartu)&&(!jenis||m.jenisKendaraan===jenis)).slice().sort((a:any,b:any)=>`${a.tanggal||''}|${memberEventTime(a)}|${a.id||''}`.localeCompare(`${b.tanggal||''}|${memberEventTime(b)}|${b.id||''}`)).forEach((m:any)=>parseKehilanganList(m).forEach((v,j)=>{if(v)merged.set(j+1,v);}));const max=merged.size?Math.max(...merged.keys()):0;return Array.from({length:max},(_,i)=>merged.get(i+1)||'');};
  const openMemberHistory=(m:any)=>{const group=memberGroup(m.jenisKendaraan,m.nomorKartu);const rows=group.map(x=>{const [y,mo,d]=(x.tanggal||'').slice(0,10).split('-');return{tanggal:y?`${d}/${mo}/${y}`:'-',jenis:x.jenisKendaraan,noKartu:x.nomorKartu,serah:x.namaSerah||'GA',terima:x.namaTerima||x.nama,status:x.statusAtEvent||(x.mode==='hilang'?'Lost':'Active'),currentStatus:memberCanonicalStatus(group),catatan:memberCatatanOf(x),kehilanganEntries:parseKehilanganList(x).map((v:string,j:number)=>({index:j+1,value:v})),ttdSerah:x.ttdSerah,ttdTerima:x.ttdTerima,mode:x.mode==='hilang'?'Kehilangan':'Penambahan',variant:'karyawan' as const,tanggalPermintaan:y?`${d}/${mo}/${y}`:'-',idKaryawan:x.idKaryawan||'-',namaLengkap:x.nama||'-',unitBagian:x.unitBagian||'-',nomorHubungi:x.nomorHubungi||'-',platNomor:x.jenisKendaraan==='Mobil'?[x.nopolGanjil,x.nopolGenap].filter(Boolean).join(' | ')||'-':x.nopol||'-',stnk:x.stnk||'',sortKey:x.updatedAt||x.tanggal||'',eventOrder:x.mode==='hilang'?2:1,catatanDetail:memberCatatanOf(x),currentCatatan:memberCurrentCatatan(group),tindakanHistory:memberTindakanHistory(x)};});setMemberHistory({jenis:m.jenisKendaraan,noKartu:m.nomorKartu,rows});};
  const oddMemberError =
    memberForm.jenisKendaraan === 'Mobil' ? validateOddPlate(memberForm.nopolGanjil) : null;
  const evenMemberError =
    memberForm.jenisKendaraan === 'Mobil' ? validateEvenPlate(memberForm.nopolGenap) : null;

  if (section === 'member') {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white">Registrasi Kartu</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">Registrasi kartu parkir karyawan.</p>
          </div>
          {canCreate && <button type="button" onClick={() => {setMemberMode('baru');setMemberForm(emptyMemberForm());setKehilanganList(['']);setMemberFormOpen(true);}} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold">+Registrasi Kartu</button>}
        </div>
        {memberFormOpen && (
        <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/50 p-3 sm:p-4 overflow-y-auto" >
        <form
          className="w-full max-w-5xl max-h-[94vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 shadow-2xl p-4 sm:p-6 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (memberSubmittingRef.current) return;
            memberSubmittingRef.current = true;
            try {
            if (memberForm.jenisKendaraan === 'Mobil') {
              const oddErr = validateOddPlate(memberForm.nopolGanjil);
              const evenErr = validateEvenPlate(memberForm.nopolGenap);
              if (oddErr || evenErr) return;
            }
            const freshMembers=(loadLocalCollection<any>('parkingMembers')||[]).filter((m:any)=>m&&typeof m==='object').map((m:any)=>Object.fromEntries(Object.entries(m).map(([k,v])=>[k,String(v??'')])));
            if(memberMode==='baru' && (()=>{const g=freshMembers.filter((m:any)=>m.jenisKendaraan===memberForm.jenisKendaraan&&m.nomorKartu===memberForm.nomorKartu);return g.length>0&&memberCanonicalStatus(g)==='Active';})()){setMemberError(`Nomor kartu ${memberForm.nomorKartu} sudah terdaftar aktif untuk ${memberForm.jenisKendaraan}.`);return;}
            if(memberMode==='hilang'){
              const best=memberKehilanganPrev(memberForm.idKaryawan,memberForm.nomorKartu,memberForm.jenisKendaraan,freshMembers);
              const lockedNow=kehilanganList.slice(0,best.length);
              if(best.length!==kehilanganList.length-1 || best.some((v,i)=>lockedNow[i]!==v)){setMembers(freshMembers);setKehilanganList([...best,'']);setMemberError('Riwayat kehilangan berubah di perangkat lain. Periksa kolom Kehilangan terbaru lalu Simpan lagi.');return;}
            }
            setMemberError('');
            const cleaned: Record<string, string> = {
              ...memberForm,
              id: `pm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              nopol: memberForm.jenisKendaraan === 'Motor' ? normalizePlateInput(memberForm.nopol).trim() : '',
              nopolGanjil: memberForm.jenisKendaraan === 'Mobil' ? normalizePlateInput(memberForm.nopolGanjil).trim() : '',
              nopolGenap: memberForm.jenisKendaraan === 'Mobil' ? normalizePlateInput(memberForm.nopolGenap).trim() : '',
              mode: memberMode, status: memberMode==='hilang'?'Lost':'Active', statusAtEvent: memberMode==='hilang'?'Lost':'Active',
              kehilangan: memberMode==='hilang' ? JSON.stringify(kehilanganList.filter(Boolean)) : '',
              updatedAt: new Date().toISOString(),
            };
            const baseMembers=(loadLocalCollection<any>('parkingMembers')||members).filter((m:any)=>m&&typeof m==='object').map((m:any)=>Object.fromEntries(Object.entries(m).map(([k,v])=>[k,String(v??'')]))) as Array<Record<string,string>>; const next = [cleaned, ...baseMembers.map((m)=>m.nomorKartu===cleaned.nomorKartu&&m.jenisKendaraan===cleaned.jenisKendaraan?{...m,status:cleaned.status}:m)];
            setMembers(next);
            saveLocalCollection('parkingMembers', next);
            setMemberForm(emptyMemberForm()); setKehilanganList(['']);
            setMemberSearch(''); setMemberVehicleFilter('ALL');
            setMemberFormOpen(false);
            } finally { memberSubmittingRef.current = false; }
          }}
        >
          <div className="flex items-center justify-between gap-3 pb-1">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">Registrasi Kartu{memberMode==='hilang' ? ' (Kehilangan)' : ''}</h2>
            <button type="button" aria-label="Tutup" onClick={closeMemberForm} className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-bold">✕</button>
          </div>
          {memberError && <div className="rounded-lg bg-red-50 text-red-700 text-xs font-semibold px-3 py-2">{memberError}</div>}<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="block text-xs font-semibold mb-1">Tanggal Permintaan</label><MayapadaDatePicker required value={memberForm.tanggal} onChange={(val) => setMemberForm(f=>({...f,tanggal:val}))} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div><label className="block text-xs font-semibold mb-1">ID Karyawan/NIK</label><input disabled={memberMode==='hilang'&&Boolean(memberForm.idKaryawan)} type="text" inputMode="numeric" required value={memberForm.idKaryawan} onChange={(e)=>{ const id=e.target.value.replace(/\D/g,''); setMemberForm({...memberForm,idKaryawan:id}); if(memberMode==='hilang'&&memberForm.nomorKartu){ const prev=memberKehilanganPrev(id,memberForm.nomorKartu,memberForm.jenisKendaraan); setKehilanganList(prev.length?[...prev,'']:['']); } }} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div><label className="block text-xs font-semibold mb-1">Nama Lengkap</label><input disabled={memberMode==='hilang'&&Boolean(memberForm.nama)} required value={memberForm.nama} onChange={(e)=>setMemberForm({...memberForm,nama:e.target.value})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div><label className="block text-xs font-semibold mb-1">Unit Bagian</label><input disabled={memberMode==='hilang'&&Boolean(memberForm.unitBagian)} required value={memberForm.unitBagian || ''} onChange={(e)=>setMemberForm({...memberForm,unitBagian:e.target.value})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div><label className="block text-xs font-semibold mb-1">Nomor Yang Bisa di Hubungi</label><input disabled={memberMode==='hilang'&&Boolean(memberForm.nomorHubungi)} type="text" inputMode="numeric" required value={memberForm.nomorHubungi || ''} onChange={(e)=>setMemberForm({...memberForm,nomorHubungi:e.target.value.replace(/\D/g,'')})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            <div><label className="block text-xs font-semibold mb-1">NOMOR KARTU</label><input disabled={memberMode==='hilang'&&Boolean(memberForm.nomorKartu)} type="text" inputMode="numeric" required value={memberForm.nomorKartu} onChange={(e)=>setMemberForm({...memberForm,nomorKartu:e.target.value.replace(/\D/g,'')})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div><label className="block text-xs font-semibold mb-1">Jenis Kendaraan</label><select disabled={memberMode==='hilang'&&Boolean(memberForm.jenisKendaraan)} required value={memberForm.jenisKendaraan} onChange={(e)=>setMemberForm({...memberForm,jenisKendaraan:e.target.value,nopol:'',nopolGanjil:'',nopolGenap:''})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option>Mobil</option><option>Motor</option></select></div>
            {memberForm.jenisKendaraan === 'Mobil' ? (<>
              <div>
                <label className="block text-xs font-semibold mb-1">Plat Nomor Ganjil</label>
                <input
                  disabled={memberMode==='hilang'&&Boolean(memberForm.nopolGanjil)}
                  required
                  value={memberForm.nopolGanjil}
                  onChange={(e)=>setMemberForm({...memberForm,nopolGanjil:normalizePlateInput(e.target.value)})}
                  placeholder="Contoh: B 1235 ABC"
                  className={`w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 text-xs ${oddMemberError ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/30' : 'border-slate-300 dark:border-slate-700'}`}
                />
                {oddMemberError && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">{oddMemberError}</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Plat Nomor Genap</label>
                <input
                  disabled={memberMode==='hilang'&&Boolean(memberForm.nopolGenap)}
                  required
                  value={memberForm.nopolGenap}
                  onChange={(e)=>setMemberForm({...memberForm,nopolGenap:normalizePlateInput(e.target.value)})}
                  placeholder="Contoh: B 1234 ABC"
                  className={`w-full px-3 py-2 rounded-xl border bg-white dark:bg-slate-900 text-xs ${evenMemberError ? 'border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/30' : 'border-slate-300 dark:border-slate-700'}`}
                />
                {evenMemberError && (
                  <p className="mt-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">{evenMemberError}</p>
                )}
              </div>
            </>) : (
              <div><label className="block text-xs font-semibold mb-1">NOPOL</label><input disabled={memberMode==='hilang'&&Boolean(memberForm.nopol)} required value={memberForm.nopol} onChange={(e)=>setMemberForm({...memberForm,nopol:normalizePlateInput(e.target.value)})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div>
            )}
            <div><label className="block text-xs font-semibold mb-1.5">STNK</label><button type="button" disabled={memberMode==='hilang'&&Boolean(memberForm.stnk)} onClick={()=>setMemberCameraOpen(true)} className="px-3 py-2 rounded-xl bg-[#0B2C5F] text-white text-xs font-semibold">Ambil Foto STNK (Kamera)</button>{memberForm.stnk && <span className="ml-2 text-[11px] text-emerald-600">Foto STNK terlampir (autocompress)</span>}</div>
          </div>
                    {memberMode === 'hilang' && (
            <div className="space-y-2">
              {kehilanganList.map((v,i)=>{ const prevCount = memberKehilanganPrev(memberForm.idKaryawan,memberForm.nomorKartu,memberForm.jenisKendaraan).length; const locked = i < prevCount; return (
                <div key={i}><label className="block text-xs font-semibold mb-1">Kehilangan {i+1}</label><input required disabled={locked} value={v} onChange={(e)=>setKehilanganList(kehilanganList.map((x,j)=>j===i?e.target.value:x))} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs disabled:bg-slate-100" /></div>); })}
            </div>
          )}
<div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label className="block text-xs font-semibold mb-1">Nama Pihak Serah</label><input required value={memberForm.namaSerah||''} onChange={e=>setMemberForm({...memberForm,namaSerah:e.target.value})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><SignaturePad value={memberForm.ttdSerah||''} onChange={v=>setMemberForm(f=>({...f,ttdSerah:v}))} label="Tanda Tangan Digital Pihak Serah" /></div><div><label className="block text-xs font-semibold mb-1">Nama Pihak Penerima</label><input required value={memberForm.namaTerima||''} onChange={e=>setMemberForm({...memberForm,namaTerima:e.target.value})} className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /><SignaturePad value={memberForm.ttdTerima||''} onChange={v=>setMemberForm(f=>({...f,ttdTerima:v}))} label="Tanda Tangan Penerima" /></div></div>
<div className="flex justify-end gap-2"><button type="button" onClick={closeMemberForm} className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold">Batal</button><button type="submit" disabled={Boolean(oddMemberError || evenMemberError) || !memberForm.tanggal || !memberForm.idKaryawan || !memberForm.nama || !memberForm.unitBagian || !memberForm.nomorHubungi || !memberForm.nomorKartu || !memberForm.jenisKendaraan || (memberForm.jenisKendaraan==='Mobil' ? (!memberForm.nopolGanjil || !memberForm.nopolGenap) : !memberForm.nopol) || !memberForm.stnk || !memberForm.namaSerah || !memberForm.namaTerima || !memberForm.ttdSerah || !memberForm.ttdTerima || (memberMode==='hilang' && kehilanganList.some((v)=>!v.trim()))} className="px-4 py-2 rounded-xl bg-[#0D3B7A] text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed">Simpan Member</button></div>
        </form>
        </div>
        )}
        {memberCameraOpen && <CameraCaptureModal open={memberCameraOpen} title="Foto STNK" onClose={()=>setMemberCameraOpen(false)} onCapture={(photo)=>{ setMemberForm((prev)=>({...prev,stnk:photo.dataUrl})); setMemberCameraOpen(false); }} />}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">{[{label:'Aktif',count:memberRows.filter(m=>(m.status||'Active')==='Active').length},{label:'Tidak Aktif',count:memberRows.filter(m=>(m.status||'Active')!=='Active'&&m.status!=='Lost').length},{label:'Hilang',count:memberRows.filter(m=>m.status==='Lost').length}].map(item=>(<div key={item.label} className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-3.5"><div className="text-[11px] text-slate-500">{item.label}</div><div className="text-xl font-bold font-mono text-slate-900 dark:text-white mt-0.5">{item.count}</div></div>))}</div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]"><Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" /><input value={memberSearch} onChange={e=>setMemberSearch(e.target.value)} placeholder="Cari nomor kartu, pemegang, ID pegawai/ruangan, atau unit..." className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs" /></div>
          <select value={memberVehicleFilter} onChange={e=>setMemberVehicleFilter(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs"><option value="ALL">Semua Kendaraan</option><option>Motor</option><option>Mobil</option></select>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
          <table className="w-full text-left text-xs"><thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800"><tr>
            {['Tanggal Serah Terima','Jenis Kendaraan','No. Kartu','Nama Pihak Serah','Nama Pihak Penerima','Status','Catatan'].map(h=><th key={h} className="px-4 py-3 font-semibold whitespace-nowrap">{h}</th>)}<th className="px-4 py-3 font-semibold text-center">Aksi</th>
          </tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {memberRows.length===0 ? <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">Belum ada data member karyawan tercatat.</td></tr> : memberRows.map((m,i)=>{const [y,mo,d]=(m.tanggal||'').slice(0,10).split('-');return(<tr key={m.id||i} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
              <td className="px-4 py-3 whitespace-nowrap">{y&&mo&&d?`${d}/${mo}/${y}`:'-'}</td><td className="px-4 py-3">{m.jenisKendaraan||'-'}</td><td className="px-4 py-3 font-mono font-semibold text-blue-600">{m.nomorKartu||'-'}</td><td className="px-4 py-3">{m.namaSerah||'GA'}</td><td className="px-4 py-3">{m.namaTerima||m.nama||'-'}</td><td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold ${memberStatusColor(m.status||'Active')}`}>{memberStatusLabel(m.status||'Active')}</span></td><td className="px-4 py-3">{memberCurrentCatatan(m._group||[m])}</td>
              <td className="px-4 py-3 text-center whitespace-nowrap">
                <button type="button" title="Riwayat Registrasi Kartu" onClick={()=>openMemberHistory(m)} className="inline-flex items-center px-2 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-black dark:text-white"><Eye className="w-3.5 h-3.5" /></button>
                {canEdit && <button type="button" title="Registrasi Kehilangan" onClick={()=>{setMemberMode('hilang');setMemberForm({...emptyMemberForm(),tanggal:localToday(),idKaryawan:m.idKaryawan,nama:m.nama,unitBagian:m.unitBagian||'',nomorHubungi:m.nomorHubungi||'',nomorKartu:m.nomorKartu,jenisKendaraan:m.jenisKendaraan,nopol:m.nopol||'',nopolGanjil:m.nopolGanjil||'',nopolGenap:m.nopolGenap||'',stnk:m.stnk||'',namaSerah:'',namaTerima:'',ttdSerah:'',ttdTerima:''});const prev=memberKehilanganPrev(m.idKaryawan,m.nomorKartu,m.jenisKendaraan);setKehilanganList(prev.length?[...prev,'']:['']);setMemberFormOpen(true);}} className="inline-flex items-center px-2 py-1 mr-1 rounded-md border border-slate-200 dark:border-slate-700 text-black dark:text-white"><Wrench className="w-3.5 h-3.5" /></button>}
                {canEdit && <button type="button" onClick={()=>{setMemberStatusTarget(m);setMemberStatus(m.status||'Active');setMemberCatatan('');setTindakanNamaUnitGA('');setTindakanTtdUnitGA('');setTindakanNamaKaryawan('');setTindakanTtdKaryawan('');}} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-[11px] font-semibold"><RefreshCw className="w-3 h-3" />Kelola Status</button>}
              </td></tr>);})}
          </tbody></table>
        </div>
        {memberHistory && (<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={()=>setMemberHistory(null)}><div className="w-full max-w-5xl max-h-[92vh] overflow-auto rounded-xl bg-white p-5 space-y-3" onClick={e=>e.stopPropagation()}><div className="flex justify-between items-center"><h2 className="text-sm font-bold">Riwayat Registrasi Kartu Parkir — {memberHistory.jenis} {memberHistory.noKartu}</h2><div className="flex gap-2"><button type="button" onClick={()=>downloadParkingCardHistoryPdf(memberHistory.jenis,memberHistory.noKartu,memberHistory.rows)} className="px-3 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold">Download PDF</button><button type="button" onClick={()=>setMemberHistory(null)} className="px-3 py-2 rounded-lg border text-xs font-bold">Tutup</button></div></div><iframe title="Preview PDF A4" className="w-full h-[70vh] border" src={buildParkingCardHistoryPdf(memberHistory.jenis,memberHistory.noKartu,memberHistory.rows).output('datauristring')} /></div></div>)}
        {memberStatusTarget && (<div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><form className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-xl bg-white dark:bg-[#0B1528] p-5 space-y-3" onSubmit={e=>{e.preventDefault();if(memberSubmittingRef.current)return;memberSubmittingRef.current=true;try{const entry={tanggal:`${localToday()}T${new Date().toTimeString().slice(0,8)}`,status:memberStatus,catatan:memberCatatan,namaUnitGA:tindakanNamaUnitGA,ttdUnitGA:tindakanTtdUnitGA,namaKaryawan:tindakanNamaKaryawan,ttdKaryawan:tindakanTtdKaryawan};let tindakanApplied=false;const freshMembers=(loadLocalCollection<any>('parkingMembers')||[]).filter((m:any)=>m&&typeof m==='object').map((m:any)=>Object.fromEntries(Object.entries(m).map(([k,v])=>[k,String(v??'')])));const next=(freshMembers.length?freshMembers:members).map(m=>{if(m.nomorKartu!==memberStatusTarget.nomorKartu||m.jenisKendaraan!==memberStatusTarget.jenisKendaraan)return m;if(m.id!==memberStatusTarget.id)return {...m,status:memberStatus};tindakanApplied=true;return {...m,status:memberStatus,catatan:memberCatatan,tindakanNamaUnitGA,tindakanTtdUnitGA,tindakanNamaKaryawan,tindakanTtdKaryawan,tanggalTindakan:entry.tanggal,tindakanHistory:JSON.stringify([...memberTindakanHistory(m),entry])};});if(!tindakanApplied){const idx=next.findIndex(m=>m.nomorKartu===memberStatusTarget.nomorKartu&&m.jenisKendaraan===memberStatusTarget.jenisKendaraan);if(idx>=0)next[idx]={...next[idx],catatan:memberCatatan,tindakanNamaUnitGA,tindakanTtdUnitGA,tindakanNamaKaryawan,tindakanTtdKaryawan,tanggalTindakan:entry.tanggal,tindakanHistory:JSON.stringify([...memberTindakanHistory(next[idx]),entry])};}setMembers(next);saveLocalCollection('parkingMembers',next);setMemberStatusTarget(null);}finally{memberSubmittingRef.current=false;}}}><h2 className="text-base font-bold">Tindakan Kartu {memberStatusTarget.nomorKartu}</h2>{(()=>{const t=memberLatestTindakan(memberStatusTarget._group||[memberStatusTarget]);return t?(<div className="rounded-lg border border-slate-200 dark:border-slate-700 p-3 space-y-2"><div className="text-xs font-semibold">Tindakan Terakhir{t.tanggal?` — ${String(t.tanggal).slice(0,10).split('-').reverse().join('/')}`:''} · {memberStatusLabel(t.status||'')}{t.catatan?`: ${t.catatan}`:''}</div><div className="grid grid-cols-2 gap-3"><div><div className="text-[11px] font-semibold mb-1">Unit GA: {t.namaUnitGA||'-'}</div>{t.ttdUnitGA&&<img src={t.ttdUnitGA} alt="TTD Unit GA" className="w-full border rounded-lg bg-white" />}</div><div><div className="text-[11px] font-semibold mb-1">Karyawan: {t.namaKaryawan||'-'}</div>{t.ttdKaryawan&&<img src={t.ttdKaryawan} alt="TTD Karyawan" className="w-full border rounded-lg bg-white" />}</div></div></div>):null;})()}<div><label className="block text-xs font-semibold mb-1">Pilih Tindakan</label><select value={memberStatus} onChange={e=>setMemberStatus(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"><option value="Active">Aktif</option><option value="Inactive">Tidak Aktif</option><option value="Lost">Hilang</option></select></div><div><label className="block text-xs font-semibold mb-1">Catatan</label><input required value={memberCatatan} onChange={e=>setMemberCatatan(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" /></div><div className="grid grid-cols-1 sm:grid-cols-2 gap-3"><div><label className="block text-xs font-semibold mb-1">Unit GA</label><SignaturePad value={tindakanTtdUnitGA} onChange={setTindakanTtdUnitGA} nameValue={tindakanNamaUnitGA} onNameChange={setTindakanNamaUnitGA} label="Nama dan Tanda Tangan" /></div><div><label className="block text-xs font-semibold mb-1">Karyawan</label><SignaturePad value={tindakanTtdKaryawan} onChange={setTindakanTtdKaryawan} nameValue={tindakanNamaKaryawan} onNameChange={setTindakanNamaKaryawan} label="Nama dan Tanda Tangan" /></div></div><div className="flex justify-end gap-2"><button type="button" onClick={()=>setMemberStatusTarget(null)} className="px-3 py-2 rounded-lg border text-xs">Batal</button><button type="submit" disabled={!memberCatatan.trim()||!tindakanNamaUnitGA.trim()||!tindakanTtdUnitGA||!tindakanNamaKaryawan.trim()||!tindakanTtdKaryawan} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold disabled:opacity-50">Terapkan</button></div></form></div>)}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Parking Revenue & Settlement</h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Rekonsiliasi pendapatan parkir harian per shift, kasir, tipe kendaraan, serta Cash vs Non-Cash.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              exportRowsToExcel(
                'Laporan-Pendapatan-Parkir',
                'Laporan Pendapatan Parkir Divisi GA',
                ['Kode', 'Tanggal', 'Shift', 'Kasir', 'Tipe Parkir', 'Jml Tx', 'Bruto', 'Diskon', 'Refund', 'Neto', 'Tunai', 'Non-Tunai', 'Settlement'],
                filtered.map((t) => ({
                  Kode: t.txCode,
                  Tanggal: t.txDate,
                  Shift: t.shift,
                  Kasir: t.cashier,
                  'Tipe Parkir': t.parkingType,
                  'Jml Tx': t.transactionCount,
                  Bruto: t.grossRevenue,
                  Diskon: t.discount,
                  Refund: t.refund,
                  Neto: t.netRevenue,
                  Tunai: t.cashPayment,
                  'Non-Tunai': t.nonCashPayment,
                  Settlement: t.settlementStatus,
                })),
                { generatedBy: userName },
              )
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0B1528] text-xs font-medium"
          >
            <Download className="w-3.5 h-3.5" />
            Export Excel
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" />
              Input Pendapatan Shift
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>}

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500">Total Pendapatan Neto</div>
          <div className="text-xl font-bold font-mono text-blue-600 mt-1">{formatIdr(totalNet)}</div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500">Volume Transaksi</div>
          <div className="text-xl font-bold font-mono mt-1">{totalTx.toLocaleString('id-ID')} kend.</div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500">Pembayaran Tunai</div>
          <div className="text-xl font-bold font-mono text-emerald-600 mt-1">{formatShortIdr(totalCash)}</div>
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500">Non-Tunai (QRIS/Flazz)</div>
          <div className="text-xl font-bold font-mono text-indigo-600 mt-1">{formatShortIdr(totalNonCash)}</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <h2 className="text-sm font-bold">Tren Pendapatan Parkir</h2>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5">
              {(['Harian', 'Mingguan', 'Bulanan', 'Tahunan'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPeriodMode(m)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium ${periodMode === m ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'}`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <RevenueBarChart items={trendSeries} />
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5">
          <h2 className="text-sm font-bold mb-3">Komposisi Tunai vs Non-Tunai</h2>
          <DonutStatusChart
            segments={[
              { label: 'Tunai', count: Math.round(totalCash / 1000), color: '#16A34A' },
              { label: 'Non-Tunai', count: Math.round(totalNonCash / 1000), color: '#2563EB' },
            ]}
            centerValue={`${totalCash + totalNonCash > 0 ? Math.round((totalNonCash / (totalCash + totalNonCash)) * 100) : 0}%`}
            centerLabel="Non-Tunai"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <h2 className="text-xs font-bold mb-2.5">Pendapatan per Shift</h2>
          <HorizontalBarBreakdown rows={byShift} valueFormatter={formatShortIdr} />
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <h2 className="text-xs font-bold mb-2.5">Pendapatan per Kasir</h2>
          <HorizontalBarBreakdown rows={byCashier} valueFormatter={formatShortIdr} />
        </div>
        <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4">
          <h2 className="text-xs font-bold mb-2.5">Pendapatan per Tipe Parkir</h2>
          <HorizontalBarBreakdown rows={byType} valueFormatter={formatShortIdr} />
        </div>
      </div>

      {/* Filters & Table */}
      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap gap-3">
        <select aria-label="Filter shift" value={shiftFilter} onChange={(e) => setShiftFilter(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
          <option value="ALL">Semua Shift</option>
          <option value="Pagi">Pagi</option>
          <option value="Siang">Siang</option>
          <option value="Malam">Malam</option>
        </select>
        <select aria-label="Filter tipe parkir" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
          <option value="ALL">Semua Tipe Parkir</option>
          {parkingTypeOptions.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
        </select>
        <select aria-label="Filter settlement" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs">
          <option value="ALL">Semua Settlement</option>
          <option value="Settled">Settled</option>
          <option value="Pending">Pending</option>
          <option value="Selisih">Selisih</option>
        </select>
      </div>

      <div className="rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800">
            <tr>
              <th className="px-4 py-3 font-semibold">Kode & Tanggal</th>
              <th className="px-4 py-3 font-semibold">Shift & Kasir</th>
              <th className="px-4 py-3 font-semibold">Tipe Parkir</th>
              <th className="px-4 py-3 font-semibold">Bruto / Potongan</th>
              <th className="px-4 py-3 font-semibold">Neto</th>
              <th className="px-4 py-3 font-semibold">Settlement</th>
              <th className="px-4 py-3 font-semibold text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">Memuat data...</td></tr>
            ) : (
              filtered.map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-3">
                    <div className="font-mono font-semibold text-blue-600">{t.txCode}</div>
                    <div className="text-[11px] font-mono text-slate-500">{t.txDate}</div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-semibold">{t.shift} · {t.cashier}</div>
                    <div className="text-[11px] text-slate-500">{t.transactionCount} transaksi</div>
                  </td>
                  <td className="px-4 py-3">{t.parkingType}</td>
                  <td className="px-4 py-3 font-mono">
                    <div>{formatIdr(t.grossRevenue)}</div>
                    <div className="text-[11px] text-slate-500">Disk: {formatIdr(t.discount)} · Ref: {formatIdr(t.refund)}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">{formatIdr(t.netRevenue)}</td>
                  <td className="px-4 py-3 font-semibold">{t.settlementStatus}</td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && t.settlementStatus !== 'Settled' && (
                      <button
                        type="button"
                        onClick={() => handleSettle(t.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-50 text-emerald-700 text-[11px] font-semibold"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Settle
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true">
          <form onSubmit={handleCreate} className="w-full max-w-lg rounded-xl bg-white dark:bg-[#0B1528] border border-slate-200 dark:border-slate-800 p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Input Pendapatan Parkir Shift</h2>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Tanggal</label>
                <MayapadaDatePicker value={txDate} onChange={(val) => setTxDate(val)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Shift</label>
                <select value={shift} onChange={(e) => setShift(e.target.value as 'Pagi' | 'Siang' | 'Malam')} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                  <option value="Pagi">Pagi</option>
                  <option value="Siang">Siang</option>
                  <option value="Malam">Malam</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Kasir</label>
                <input type="text" required value={cashier} onChange={(e) => setCashier(e.target.value)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Tipe Parkir</label>
                <select value={parkingType} onChange={(e) => setParkingType(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                  {parkingTypeOptions.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Jumlah Kendaraan/Tx</label>
                <input type="number" value={txCount} onChange={(e) => setTxCount(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Bruto (Rp)</label>
                <input type="number" value={gross} onChange={(e) => setGross(e.target.value)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Diskon (Rp)</label>
                <input type="number" value={discount} onChange={(e) => setDiscount(e.target.value)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Refund (Rp)</label>
                <input type="number" value={refund} onChange={(e) => setRefund(e.target.value)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
            </div>
            <div className="rounded-lg bg-blue-50 dark:bg-blue-950/30 p-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-blue-700 dark:text-sky-300">Pendapatan Neto (Bruto - Diskon - Refund)</span>
              <span className="text-base font-bold font-mono text-blue-700 dark:text-sky-300">{formatIdr(liveNet)}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-semibold mb-1">Tunai (Rp)</label>
                <input type="number" value={cashPay} onChange={(e) => setCashPay(e.target.value)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Non-Tunai (Rp)</label>
                <input type="number" value={nonCashPay} onChange={(e) => setNonCashPay(e.target.value)} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono" />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Status Settlement</label>
                <select value={settlementStatus} onChange={(e) => setSettlementStatus(e.target.value as 'Settled' | 'Pending' | 'Selisih')} className="w-full px-2 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs">
                  <option value="Settled">Settled</option>
                  <option value="Pending">Pending</option>
                  <option value="Selisih">Selisih</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Catatan</label>
              <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs">Batal</button>
              <button type="submit" className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold">Simpan Pendapatan</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
