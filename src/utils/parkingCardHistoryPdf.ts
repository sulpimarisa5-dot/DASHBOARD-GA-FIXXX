import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
export interface ParkingHistoryRow { tanggal:string; jenis:string; noKartu:string; serah:string; terima:string; status:string; catatan:string; }
export function buildParkingCardHistoryPdf(jenis:string,noKartu:string,rows:ParkingHistoryRow[]){
 const doc=new jsPDF({orientation:'landscape',unit:'mm',format:'a4'});
 doc.setFillColor(10,54,108); doc.rect(0,0,297,24,'F');
 doc.setTextColor(255,255,255); doc.setFont('helvetica','bold'); doc.setFontSize(14);
 doc.text('MAYAPADA HOSPITAL KUNINGAN — GENERAL AFFAIRS OPERATIONS',148.5,10,{align:'center'});
 doc.setFontSize(11); doc.text(`RIWAYAT REGISTRASI KARTU PARKIR — ${jenis} ${noKartu}`,148.5,18,{align:'center'});
 doc.setTextColor(0,0,0);
 autoTable(doc,{startY:30,head:[['No','Tanggal Serah Terima','Jenis Kendaraan','No. Kartu','Nama Pihak Serah','Nama Pihak Penerima','Status','Catatan']],body:rows.map((r,i)=>[i+1,r.tanggal,r.jenis,r.noKartu,r.serah,r.terima,r.status,r.catatan]),styles:{fontSize:9},headStyles:{fillColor:[10,54,108]}});
 return doc;
}
export function downloadParkingCardHistoryPdf(jenis:string,noKartu:string,rows:ParkingHistoryRow[]){buildParkingCardHistoryPdf(jenis,noKartu,rows).save(`Riwayat-Registrasi-Kartu-Parkir-${jenis}-${noKartu.replace(/\s+/g,'-')}.pdf`);}
