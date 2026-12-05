-- IT device rent from the buying price (Fauzan, 2 Dec 2026, preset answer 1: "Ok. Just read buying price. For what old
-- item, we charge 300 per month for 36 month."; rule IT-RENT-PRICE). Separate reviewed module; never run implicitly.
-- NOT on db/release-manifest.json: it runs in the one staging run with the other off-list modules.
--
-- A rental bill may now come from the devices' buying prices (source 'buying_price') beside the IT Manager's rates by
-- kind. The base guard prima.it_operations_guard() is replaced by the same function with one more branch, which
-- recomputes every line from the database itself:
--   * the buying price is the device kind's unit price on the received IT purchase the device came from (the lowest
--     when several); an old device with no buying price is RM300 a month;
--   * the monthly rent is the price / 36, rounded to the sen, the 36th month taking the remaining sen;
--   * the months are counted from earlier 'buying_price' bills charging the device; after 36 it is paid in full and
--     a bill charging it is refused.
-- Every other branch is unchanged from the base. The API's IT operations readiness accepts this function's body as
-- well as the base one. Rental corrections still apply only to bills from the IT Manager's rates.
BEGIN;
CREATE OR REPLACE FUNCTION prima.it_buying_price(asset jsonb) RETURNS numeric LANGUAGE sql STABLE SET search_path=pg_catalog, prima AS $$
 SELECT min((i->>'unitPrice')::numeric) FROM prima.it_purchases p, jsonb_array_elements(coalesce(p.data->'items','[]'::jsonb)) i
  WHERE p.id=asset->>'purchaseId' AND p.data->>'status' IN ('received','partially_received') AND i->>'kind'=asset->>'kind'
    AND jsonb_typeof(i->'unitPrice')='number' AND (i->>'unitPrice')::numeric>0
$$;
-- This month's rent in RM, or NULL when the device is paid in full (36 billed months).
CREATE OR REPLACE FUNCTION prima.it_rent_month(asset jsonb, period text) RETURNS numeric LANGUAGE plpgsql STABLE SET search_path=pg_catalog, prima AS $$
DECLARE billed integer; price numeric; cents numeric; per numeric;
BEGIN
 SELECT count(*) INTO billed FROM prima.it_rental_bills b, LATERAL jsonb_array_elements(coalesce(b.data->'assetSnapshot','[]'::jsonb)) x
  WHERE b.data->>'source'='buying_price' AND b.data->>'period'<period AND x->>'id'=asset->>'id';
 IF billed>=36 THEN RETURN NULL; END IF;
 price:=prima.it_buying_price(asset);
 IF price IS NULL THEN RETURN 300; END IF;
 cents:=round(price*100); per:=round(cents/36);
 IF billed=35 THEN RETURN greatest(0,cents-per*35)/100; END IF;
 RETURN per/100;
END $$;
REVOKE ALL ON FUNCTION prima.it_buying_price(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION prima.it_rent_month(jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prima.it_buying_price(jsonb) TO prima_app;
GRANT EXECUTE ON FUNCTION prima.it_rent_month(jsonb,text) TO prima_app;
CREATE OR REPLACE FUNCTION prima.it_operations_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog, prima AS $$
DECLARE d jsonb:=NEW.data; a text:=current_setting('app.user_id',true); today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date; n integer; rate jsonb; item jsonb; asset jsonb; job jsonb; subtotal numeric:=0; computed jsonb; kind text; cnt integer; price numeric; dt date;
BEGIN
 IF current_user<>'prima_app' THEN RETURN NEW; END IF;
 IF NEW.id IS DISTINCT FROM d->>'id' THEN RAISE EXCEPTION 'IT operation identity mismatch'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('it-manual:create'));
 IF TG_OP='UPDATE' THEN
  IF TG_TABLE_NAME<>'it_rental_bills' OR NOT prima.it_operations_permission('finance') OR NEW.id IS DISTINCT FROM OLD.id OR (d-'paid') IS DISTINCT FROM (OLD.data-'paid') OR coalesce(OLD.data->'paid','null'::jsonb)<>'null'::jsonb OR jsonb_typeof(d->'paid') IS DISTINCT FROM 'object' OR ((d->'paid')-ARRAY['by','at','ref'])<>'{}'::jsonb OR length(trim(coalesce(d#>>'{paid,ref}','')))<3 OR d#>>'{paid,by}' IS DISTINCT FROM (SELECT data->>'name' FROM prima.users WHERE id=a) OR ((d#>>'{paid,at}')::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur')::date IS DISTINCT FROM today THEN RAISE EXCEPTION 'Only Finance may record payment; snapshot immutable'; END IF;
  RETURN NEW;
 END IF;
 IF TG_TABLE_NAME='it_operational_receipts' THEN
  IF NOT prima.it_record_permission('manual') OR d->>'userId' IS DISTINCT FROM a OR NEW.id IS DISTINCT FROM a||':'||(d->>'requestId') OR coalesce(d->>'requestId','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR coalesce(d->>'hash','')!~'^[0-9a-f]{64}$' OR coalesce(d->>'kind','') NOT IN ('rental_rates','rental_bill','rental_history','asset_inspection') OR (d-ARRAY['id','userId','requestId','kind','hash','outcome','recordId','version','message','at'])<>'{}'::jsonb OR (d->>'at')::timestamptz IS NULL THEN RAISE EXCEPTION 'Invalid operation receipt'; END IF;
  IF ((d->>'outcome'='committed' AND length(coalesce(d->>'recordId',''))>0 AND coalesce(d->>'version','')~'^[1-9][0-9]{0,8}$' AND d->'message'='null'::jsonb) OR (d->>'outcome'='rejected' AND d->'recordId'='null'::jsonb AND d->'version'='null'::jsonb AND jsonb_typeof(d->'message')='string')) IS NOT TRUE THEN RAISE EXCEPTION 'Invalid terminal operation receipt'; END IF;
  RETURN NEW;
 END IF;
 IF NOT prima.it_record_permission('manual') THEN RAISE EXCEPTION 'IT actor required'; END IF;
 IF TG_TABLE_NAME IN ('it_rental_rates','it_asset_inspections') THEN
  IF d->>'byId' IS DISTINCT FROM a OR (d->>'at')::timestamptz IS NULL OR length(trim(coalesce(d->>'evidence','')))<3 OR coalesce(d->>'version','')!~'^[1-9][0-9]{0,8}$' THEN RAISE EXCEPTION 'Actor, evidence and version required'; END IF;
 END IF;
 IF TG_TABLE_NAME='it_rental_rates' THEN
  IF NOT prima.it_record_permission('manager') OR d->>'currency' IS DISTINCT FROM 'MYR' OR jsonb_typeof(d->'monthly') IS DISTINCT FROM 'object' OR d->'monthly'='{}'::jsonb THEN RAISE EXCEPTION 'Manager rate approval required'; END IF;
  dt:=(d->>'effectiveOn')::date;
  IF dt IS NULL OR to_char(dt,'YYYY-MM-DD') IS DISTINCT FROM d->>'effectiveOn' OR extract(day FROM dt)<>1 THEN RAISE EXCEPTION 'Monthly effective date required'; END IF;
  SELECT coalesce(max((data->>'version')::integer),0)+1 INTO n FROM prima.it_rental_rates;
  IF (d->>'version')::integer<>n THEN RAISE EXCEPTION 'Stale rate version'; END IF;
  FOR kind,item IN SELECT key,value FROM jsonb_each(d->'monthly') LOOP
   IF kind NOT IN ('LAPTOP','DESKTOP','PHONE','TABLET','PRINTER','NETWORK','CCTV','OTHER') OR jsonb_typeof(item)<>'number' OR (item::text)::numeric<0 OR (item::text)::numeric>10000000 OR trunc((item::text)::numeric,2)<>(item::text)::numeric THEN RAISE EXCEPTION 'Invalid MYR rate'; END IF;
  END LOOP;
 ELSIF TG_TABLE_NAME='it_asset_inspections' THEN
  SELECT data INTO asset FROM prima.it_assets WHERE id=d->>'assetId' FOR SHARE;
  SELECT data INTO job FROM prima.it_jobs WHERE id=d->>'jobId' FOR SHARE;
  IF job IS NULL OR job->>'assigneeId' IS DISTINCT FROM a OR coalesce(job->>'status','') NOT IN ('todo','doing','returned') THEN RAISE EXCEPTION 'Own assigned open inspection job required'; END IF;
  IF asset IS NULL OR asset->>'status'='disposed' OR coalesce(d->>'condition','') NOT IN ('healthy','attention','unsafe') OR length(trim(coalesce(d->>'findings','')))<3 OR (d->>'condition'<>'healthy' AND length(trim(coalesce(d->>'followUp','')))<3) THEN RAISE EXCEPTION 'Inspection evidence required'; END IF;
  dt:=(d->>'inspectedOn')::date;
  IF dt IS NULL OR to_char(dt,'YYYY-MM-DD') IS DISTINCT FROM d->>'inspectedOn' OR dt>today OR d->>'nextDueOn' IS DISTINCT FROM to_char(dt+interval '6 months','YYYY-MM-DD') THEN RAISE EXCEPTION 'Invalid inspection due date'; END IF;
  SELECT coalesce(max((data->>'version')::integer),0)+1 INTO n FROM prima.it_asset_inspections WHERE data->>'assetId'=d->>'assetId';
  IF (d->>'version')::integer<>n OR EXISTS(SELECT 1 FROM prima.it_asset_inspections WHERE data->>'assetId'=d->>'assetId' AND data->>'inspectedOn'>d->>'inspectedOn') THEN RAISE EXCEPTION 'Stale inspection'; END IF;
 ELSIF TG_TABLE_NAME='it_rental_bills' THEN
  IF d->>'createdById' IS DISTINCT FROM a OR d->>'issuedBy' IS DISTINCT FROM (SELECT data->>'name' FROM prima.users WHERE id=a) OR (d->>'issuedAt')::timestamptz IS NULL OR coalesce(d->>'requestId','')!~'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' OR d->>'currency' IS DISTINCT FROM 'MYR' OR d->'paid' IS DISTINCT FROM 'null'::jsonb OR coalesce(d->>'source','') NOT IN ('configured_rates','historical_record','buying_price') OR length(trim(coalesce(d->>'evidence','')))<3 OR length(trim(coalesce(d->>'invoiceRef','')))<3 OR NOT EXISTS(SELECT 1 FROM prima.companies WHERE id=d->>'companyId') THEN RAISE EXCEPTION 'Explicit rental billing data required'; END IF;
  dt:=((d->>'period')||'-01')::date;
  IF dt IS NULL OR to_char(dt,'YYYY-MM') IS DISTINCT FROM d->>'period' OR dt>date_trunc('month',today) OR jsonb_typeof(d->'total') IS DISTINCT FROM 'number' OR (d->>'total')::numeric<0 OR trunc((d->>'total')::numeric,2)<>(d->>'total')::numeric THEN RAISE EXCEPTION 'Invalid monthly bill'; END IF;
  IF d->>'source'='historical_record' THEN
   IF d->'lines' IS DISTINCT FROM '[]'::jsonb OR d->'assetSnapshot' IS DISTINCT FROM '[]'::jsonb OR d->'rateId' IS DISTINCT FROM 'null'::jsonb OR d->'rateVersion' IS DISTINCT FROM 'null'::jsonb OR d->'rateEffectiveOn' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'History must not invent rates or assets'; END IF;
  ELSIF d->>'source'='buying_price' THEN
   -- Rent from the buying price (rule IT-RENT-PRICE, Fauzan 2 Dec 2026; module it-rent-price-v1): no rate snapshot.
   IF d->'rateId' IS DISTINCT FROM 'null'::jsonb OR d->'rateVersion' IS DISTINCT FROM 'null'::jsonb OR d->'rateEffectiveOn' IS DISTINCT FROM 'null'::jsonb OR jsonb_typeof(d->'assetSnapshot') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'assetSnapshot')=0 OR jsonb_array_length(d->'assetSnapshot')>1000 THEN RAISE EXCEPTION 'Asset snapshot required, no rate'; END IF;
   IF (SELECT count(*) FROM jsonb_array_elements(d->'assetSnapshot'))<>(SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(d->'assetSnapshot') x) THEN RAISE EXCEPTION 'Duplicate asset snapshot'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(d->'assetSnapshot') ORDER BY value->>'id' LOOP
    SELECT data INTO asset FROM prima.it_assets WHERE id=item->>'id' FOR SHARE;
    IF asset IS NULL OR item->>'version' IS DISTINCT FROM encode(sha256(convert_to('['||coalesce((asset->'id')::text,'null')||','||coalesce((asset->'tag')::text,'null')||','||coalesce((asset->'kind')::text,'null')||','||coalesce((asset->'ownerId')::text,'null')||','||coalesce((asset->'status')::text,'null')||','||coalesce((asset->'assignedTo')::text,'null')||','||coalesce(nullif((asset#>'{manual,version}')::text,'null'),'0')||CASE WHEN asset ? 'correction' THEN ','||(asset#>'{correction,version}')::text ELSE '' END||']','UTF8')),'hex') OR asset->>'ownerId' IS DISTINCT FROM d->>'companyId' OR coalesce(asset->>'status','') NOT IN ('in_use','repair') OR (item-ARRAY['version']) IS DISTINCT FROM jsonb_build_object('id',asset->>'id','tag',asset->>'tag','kind',asset->>'kind','ownerId',asset->>'ownerId','status',asset->>'status') OR EXISTS(SELECT 1 FROM prima.it_rental_bills b, LATERAL jsonb_array_elements(coalesce(b.data->'assetSnapshot','[]'::jsonb)) x WHERE b.data->>'period'=d->>'period' AND x->>'id'=item->>'id') THEN RAISE EXCEPTION 'Asset snapshot stale or already billed'; END IF;
    IF prima.it_rent_month(asset,d->>'period') IS NULL THEN RAISE EXCEPTION 'Device rent already paid in full'; END IF;
   END LOOP;
   SELECT coalesce(jsonb_agg(jsonb_build_object('kind',z.kind,'basis',z.basis,'count',z.qty,'rate',z.rate,'amount',z.rate*z.qty) ORDER BY z.kind COLLATE "C",z.basis COLLATE "C",z.rate),'[]'::jsonb),coalesce(sum(z.rate*z.qty),0) INTO computed,subtotal
     FROM (SELECT x->>'kind' kind,CASE WHEN prima.it_buying_price(a.data) IS NULL THEN 'no_price' ELSE 'buying_price' END basis,prima.it_rent_month(a.data,d->>'period') rate,count(*)::integer qty
       FROM jsonb_array_elements(d->'assetSnapshot') x JOIN prima.it_assets a ON a.id=x->>'id' GROUP BY 1,2,3) z;
   IF d->'lines' IS DISTINCT FROM computed OR (d->>'total')::numeric<>subtotal THEN RAISE EXCEPTION 'Immutable billing calculation mismatch'; END IF;
  ELSE
   SELECT data INTO rate FROM prima.it_rental_rates WHERE data->>'effectiveOn'<=to_char(dt,'YYYY-MM-DD') ORDER BY data->>'effectiveOn' DESC,(data->>'version')::integer DESC LIMIT 1;
   IF rate IS NULL OR d->>'rateId' IS DISTINCT FROM rate->>'id' OR d->'rateVersion' IS DISTINCT FROM rate->'version' OR d->'rateEffectiveOn' IS DISTINCT FROM rate->'effectiveOn' OR jsonb_typeof(d->'assetSnapshot') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'assetSnapshot')=0 THEN RAISE EXCEPTION 'Applicable rate and asset snapshot required'; END IF;
   IF (SELECT count(*) FROM jsonb_array_elements(d->'assetSnapshot'))<>(SELECT count(DISTINCT x->>'id') FROM jsonb_array_elements(d->'assetSnapshot') x) THEN RAISE EXCEPTION 'Duplicate asset snapshot'; END IF;
   FOR item IN SELECT value FROM jsonb_array_elements(d->'assetSnapshot') ORDER BY value->>'id' LOOP
    SELECT data INTO asset FROM prima.it_assets WHERE id=item->>'id' FOR SHARE;
    IF asset IS NULL OR item->>'version' IS DISTINCT FROM encode(sha256(convert_to('['||coalesce((asset->'id')::text,'null')||','||coalesce((asset->'tag')::text,'null')||','||coalesce((asset->'kind')::text,'null')||','||coalesce((asset->'ownerId')::text,'null')||','||coalesce((asset->'status')::text,'null')||','||coalesce((asset->'assignedTo')::text,'null')||','||coalesce(nullif((asset#>'{manual,version}')::text,'null'),'0')||CASE WHEN asset ? 'correction' THEN ','||(asset#>'{correction,version}')::text ELSE '' END||']','UTF8')),'hex') OR asset->>'ownerId' IS DISTINCT FROM d->>'companyId' OR coalesce(asset->>'status','') NOT IN ('in_use','repair') OR (item-ARRAY['version']) IS DISTINCT FROM jsonb_build_object('id',asset->>'id','tag',asset->>'tag','kind',asset->>'kind','ownerId',asset->>'ownerId','status',asset->>'status') OR EXISTS(SELECT 1 FROM prima.it_rental_bills b, LATERAL jsonb_array_elements(coalesce(b.data->'assetSnapshot','[]'::jsonb)) x WHERE b.data->>'period'=d->>'period' AND x->>'id'=item->>'id') THEN RAISE EXCEPTION 'Asset snapshot stale or already billed'; END IF;
   END LOOP;
   computed:='[]'::jsonb;
   FOR kind,cnt IN SELECT x->>'kind',count(*)::integer FROM jsonb_array_elements(d->'assetSnapshot') x GROUP BY x->>'kind' ORDER BY x->>'kind' LOOP
    price:=(rate->'monthly'->>kind)::numeric;
    IF price IS NULL THEN RAISE EXCEPTION 'Missing approved rate'; END IF;
    computed:=computed||jsonb_build_array(jsonb_build_object('kind',kind,'count',cnt,'rate',price,'amount',price*cnt));subtotal:=subtotal+price*cnt;
   END LOOP;
   IF d->'lines' IS DISTINCT FROM computed OR (d->>'total')::numeric<>subtotal THEN RAISE EXCEPTION 'Immutable billing calculation mismatch'; END IF;
  END IF;
 END IF;
 RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION prima.it_operations_guard() FROM PUBLIC;
COMMIT;
