UPDATE notifications
SET body = REPLACE(
  REPLACE(body, 'Keep your seat for €1.49/month (AED 5.99).', 'Yearly is AED 79.99/year (4 months free) or AED 9.99/month.'),
  '€1.49/month (AED 5.99)',
  'AED 79.99/year (4 months free) or AED 9.99/month'
)
WHERE kind = 'billing' AND body LIKE '%€%';
