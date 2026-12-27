import { Card, CardContent } from '@/components/ui/card';
import { AlertCircle } from 'lucide-react';
import { Link } from 'wouter';

export default function NotFound() {
  return (
    <div dir="rtl" className="min-h-screen w-full flex items-center justify-center bg-gray-50 p-4">
      <Card className="w-full max-w-md mx-4">
        <CardContent className="pt-6 text-center">
          <div className="flex items-center justify-center mb-4 gap-2">
            <AlertCircle className="h-8 w-8 text-red-500" />
            <h1 className="text-2xl font-bold text-gray-900">
              الصفحة غير موجودة (404)
            </h1>
          </div>

          <p className="mt-3 text-sm text-gray-600">
            الرابط الذي طلبته غير متاح أو ربما تم نقله.
          </p>

          <Link
            href="/"
            className="mt-5 inline-flex items-center justify-center rounded-lg bg-gray-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-gray-700"
          >
            العودة إلى قائمة الطعام
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}
