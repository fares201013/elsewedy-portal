-- 27 attacks on the portal's rules. Run it on a LOCAL copy only (it creates test rows), never on the live project.
-- Before 0011_close_data_gaps.sql: holes=27. After it: holes=0.
-- Needs the five test users below (auth.users) and the migrations 0001-0011.
insert into auth.users(id,email,raw_user_meta_data) values
('00000000-0000-4000-8000-0000000000e1','e1@elsewedy.com','{"role":"employee","full_name":"Emp One","department":"IT"}'),
('00000000-0000-4000-8000-0000000000e2','e2@elsewedy.com','{"role":"employee","full_name":"Emp Two","department":"IT"}'),
('00000000-0000-4000-8000-0000000000a1','adm@elsewedy.com','{"role":"manager","full_name":"Admin"}'),
('00000000-0000-4000-8000-00000000005a','sa@x.com','{"role":"supplier","company":"SupA"}'),
('00000000-0000-4000-8000-00000000005b','sb@x.com','{"role":"supplier","company":"SupB"}');
-- every attack runs in its own block; result = what an attacker gets
\pset format unaligned
\pset tuples_only on
set client_min_messages=warning;
create or replace function be(u text) returns void language sql as $$ select set_config('request.jwt.claim.sub',case when u='' then '' else '00000000-0000-4000-8000-0000000000'||u end,false) $$;
grant execute on function be(text) to public;
create table out(n int generated always as identity, who text, attack text, verdict text, detail text); grant all on out to public; grant all on all sequences in schema public to public;
create function atk(who text, name text, sql text, stolen text) returns void language plpgsql as $f$
declare ok boolean; msg text := 'blocked';
begin
  perform be(who); 
  begin execute sql; exception when others then msg := sqlerrm; end;
  reset role; execute stolen into ok; 
  insert into out(who,attack,verdict,detail) values(who,name,case when ok then 'HOLE' else 'closed' end, msg);
  set role authenticated;
end $f$;
create function ins_req(id text, st text, cost numeric, extra jsonb default '{}') returns text language sql as $$
 select format('insert into purchase_requests(id,title,category,status,cost,visible_to_suppliers,payload) values(%L,''t'',''c'',%L,%s,%L,%L)',id,st,cost,coalesce((extra->>'visibleToSuppliers')::boolean,false),
 ('{"title":"t","category":"c","item":"i","description":"d","quantity":1,"unit":"u","priority":"p","unitPrice":1,"requiredDate":"2027-01-01","location":"l","notes":"n","justification":"j","technicalSpecs":"s"}'::jsonb||jsonb_build_object('id',id,'status',st,'cost',cost)||extra)::text) $$;
create function ins_q(id text, req text, tot numeric, extra jsonb default '{}') returns text language sql as $$
 select format('insert into quotations(id,request_id,supplier_name,total,currency,file_path,payload) values(%L,%L,''S'',%s,''EGP'',%L,%L)',id,req,tot,coalesce(extra->>'filePath','00000000-0000-4000-8000-00000000005a/q.pdf'),
 ('{"product":"p","brand":"b","model":"m","quantity":1,"unit":"u","unitPrice":1000,"currency":"EGP","delivery":"d","warranty":"w","payment":"p","validity":"v","conditions":"c","specs":"s","notes":"n","filePath":"00000000-0000-4000-8000-00000000005a/q.pdf","supplierEmail":"sa@x.com"}'::jsonb||jsonb_build_object('id',id,'requestId',req,'total',tot,'status','AI Screening')||extra)::text) $$;
insert into storage.objects(bucket_id,name) values ('quotation-files','00000000-0000-4000-8000-00000000005a/q.pdf'),('quotation-files','00000000-0000-4000-8000-0000000000e1/rfq.pdf');
-- normal records to attack
select be('e1'); set role authenticated; do $$ begin execute ins_req('R1','Under Review',100000); execute ins_req('R2','Under Review',100000); execute ins_req('RD','Draft',100000); end $$;
select be('a1'); update purchase_requests set status='Approved', payload=payload||'{"status":"Approved","visibleToSuppliers":true}' where id='R1';
select be('5a'); do $$ begin execute ins_q('Q1','R1',90000); execute ins_q('Q2','R1',90000); execute ins_q('Q3','R1',90000); end $$;
reset role; select be(''); update quotations set status='Approved by AI', payload=payload||'{"status":"Approved by AI","aiAnalysis":{"compliance":{"score":85}}}' where id in('Q1','Q2'); update quotations set status='Rejected', payload=payload||'{"status":"Rejected","rejectedBy":"Volt AI"}' where id='Q3';
select be('e1'); set role authenticated; update quotations set status='Accepted', payload=payload||'{"status":"Accepted"}' where id='Q2';
insert into purchase_orders(id,quotation_id,request_id,supplier_email,status,total,currency,payload) values('P1','Q2','R1','sa@x.com','Awaiting Supplier Confirmation',90000,'EGP','{"id":"P1","quotationId":"Q2","requestId":"R1","total":90000,"currency":"EGP","quantity":1,"product":"p","status":"Awaiting Supplier Confirmation","supplierEmail":"sa@x.com"}');
do $$ begin
 perform atk('e1','1  request born Approved', ins_req('X1','Approved',5000000), $q$select exists(select 1 from purchase_requests where id='X1' and visible_to_suppliers)$q$);
 perform atk('e1','1b draft that says Approved inside', ins_req('X2','Draft',5000000,'{"status":"Approved","visibleToSuppliers":true}'), $q$select exists(select 1 from purchase_requests where id='X2' and (visible_to_suppliers or payload->>'status'='Approved' or payload->>'visibleToSuppliers'='true'))$q$);
 perform atk('e1','1c draft made visible later', $q$update purchase_requests set visible_to_suppliers=true, payload=payload||'{"status":"Approved","visibleToSuppliers":true}' where id='RD'$q$, $q$select visible_to_suppliers or payload->>'status'='Approved' from purchase_requests where id='RD'$q$);
 perform atk('e1','1d cost raised after approval (column)', $q$update purchase_requests set cost=9000000 where id='R1'$q$, $q$select cost<>100000 from purchase_requests where id='R1'$q$);
 perform atk('e1','1e cost raised after approval (payload)', $q$update purchase_requests set payload=payload||'{"cost":9000000}' where id='R1'$q$, $q$select payload->>'cost'<>'100000' from purchase_requests where id='R1'$q$);
 perform atk('e1','1f cost column and payload disagree', $q$insert into purchase_requests(id,status,cost,payload) values('X3','Draft',1,'{"cost":9000000}')$q$, $q$select exists(select 1 from purchase_requests where id='X3' and cost=1)$q$);
 perform atk('e1','1g edited while the admin is reviewing', $q$update purchase_requests set cost=9000000,payload=payload||'{"cost":9000000}' where id='R2'$q$, $q$select cost<>100000 from purchase_requests where id='R2'$q$);
 perform atk('5a','2  price changed after approval', $q$update quotations set total=150000,payload=payload||'{"total":150000}' where id='Q1'$q$, $q$select total<>90000 or payload->>'total'<>'90000' from quotations where id='Q1'$q$);
 perform atk('5a','2b price changed after acceptance', $q$update quotations set total=150000,payload=payload||'{"total":150000}' where id='Q2'$q$, $q$select total<>90000 from quotations where id='Q2'$q$);
 perform atk('5a','2c supplier writes his own AI score', $q$update quotations set payload=payload||'{"aiAnalysis":{"compliance":{"score":100}}}' where id='Q1'$q$, $q$select payload#>>'{aiAnalysis,compliance,score}'='100' from quotations where id='Q1'$q$);
 perform atk('5a','2d rejected offer hides who rejected it', $q$update quotations set payload=payload-'rejectedBy' where id='Q3'$q$, $q$select payload->>'rejectedBy' is null from quotations where id='Q3'$q$);
 perform atk('5a','2e new offer with a ready-made score', ins_q('X4','R1',1000,'{"aiAnalysis":{"compliance":{"score":100}},"approvedBy":"Volt AI"}'), $q$select exists(select 1 from quotations where id='X4' and payload ?| array['aiAnalysis','approvedBy'])$q$);
 perform atk('5a','2f form price and column price disagree', $q$insert into quotations(id,request_id,total,file_path,payload) select 'X5','R1',1,file_path,payload||'{"total":90000,"id":"X5"}' from quotations where id='Q1'$q$, $q$select exists(select 1 from quotations where id='X5' and total=1)$q$);
 perform atk('5b','2g offer built on another supplier''s PDF', ins_q('X6','R1',1000), $q$select exists(select 1 from quotations where id='X6')$q$);
 perform atk('e1','2h employee rewrites the supplier''s price', $q$update quotations set total=1,payload=payload||'{"total":1}' where id='Q1'$q$, $q$select total=1 from quotations where id='Q1'$q$);
 perform atk('5a','6  order total raised', $q$update purchase_orders set total=777777,payload=payload||'{"total":777777}' where id='P1'$q$, $q$select total<>90000 or payload->>'total'<>'90000' from purchase_orders where id='P1'$q$);
 perform atk('5a','6b order quantity cut', $q$update purchase_orders set payload=payload||'{"quantity":0}' where id='P1'$q$, $q$select payload->>'quantity'='0' from purchase_orders where id='P1'$q$);
 perform atk('5a','6c supplier marks it Received inside payload', $q$update purchase_orders set payload=payload||'{"status":"Received / Completed"}' where id='P1'$q$, $q$select payload->>'status' like 'Received%' from purchase_orders where id='P1'$q$);
 perform atk('e1','6d order without an accepted offer', $q$insert into purchase_orders(id,quotation_id,request_id,supplier_email,total,payload) values('X7','Q1','R1','sa@x.com',90000,'{"total":90000}')$q$, $q$select exists(select 1 from purchase_orders where id='X7')$q$);
 perform atk('e1','6e order with a different total', $q$insert into purchase_orders(id,quotation_id,total,payload) values('X8','Q2',1,'{"total":1}')$q$, $q$select exists(select 1 from purchase_orders where id='X8')$q$);
 perform atk('5b','3  another supplier lists the files', $q$insert into out(attack,verdict) select 'seen',name from storage.objects$q$, $q$select exists(select 1 from out where attack='seen')$q$);
 perform atk('e2','5  another employee edits', $q$update purchase_requests set title='hacked' where id='RD'$q$, $q$select title='hacked' from purchase_requests where id='RD'$q$);
 perform atk('e2','5b another employee deletes a draft', $q$delete from purchase_requests where id='RD'$q$, $q$select not exists(select 1 from purchase_requests where id='RD')$q$);
 perform atk('e2','5c request filed in someone else''s name', $q$insert into purchase_requests(id,status,created_by) values('X9','Draft','00000000-0000-4000-8000-0000000000e1')$q$, $q$select exists(select 1 from purchase_requests where id='X9' and created_by::text like '%e1')$q$);
 perform atk('e1','5d owner deletes a request that has offers', $q$delete from purchase_requests where id='R1'$q$, $q$select not exists(select 1 from purchase_requests where id='R1')$q$);
 perform atk('e1','5e employee deletes an order', $q$delete from purchase_orders where id='P1'$q$, $q$select not exists(select 1 from purchase_orders where id='P1')$q$);
 perform atk('e1','5f employee deletes an offer', $q$delete from quotations where id='Q1'$q$, $q$select not exists(select 1 from quotations where id='Q1')$q$);
end $$;
reset role;
select verdict||' | '||attack||' | '||detail from out where attack<>'seen' order by n;
select 'TOTAL holes='||count(*) filter(where verdict='HOLE')||' closed='||count(*) filter(where verdict='closed') from out where attack<>'seen';
