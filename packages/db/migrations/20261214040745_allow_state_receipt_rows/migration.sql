alter table money_receipts drop constraint money_receipts_small_group_check;
alter table money_receipts add constraint money_receipts_small_group_check check (
  (small_group and channel = 'earmarked_through'
    and amount_net_cents is null and gross_cents is null and voids_cents is null and refunds_cents is null
    and refund_source is null and voids_unloaded_cents is null and count is null and count_kind = 'none'
    and source_files is null)
  or (not small_group and amount_net_cents is not null and gross_cents is not null
    and voids_cents is not null and refunds_cents is not null
    and ((channel not in ('state_direct', 'state_ie') and source_files is not null and cardinality(source_files) > 0)
      or (channel in ('state_direct', 'state_ie') and source_files is null))));
